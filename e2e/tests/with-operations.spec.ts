import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { expectNothingCutOff, expectSaid, expectStage, jobLine, openMore, readMailboxes, runScript, sentByCrm, shot, signIn, storyLine, writeMessage } from './helpers';

// What operations does with the customer while an order is theirs: the welcome a customer gets
// can differ by state, operations connect a mailbox of their own, write from the order and read
// the answer there, and the job's list is written from the quote the assistant read at the push,
// checked, and set back to what the quote says where it differs. At the very end the order's
// salesperson is deleted and a colleague takes it over. Runs after the other files: it uses the
// order the-assistant.spec.ts pushed and had read, and takes over the salesperson's mailbox of the
// stand-in for Zoho.
test.describe.configure({ mode: 'serial' });

const CUSTOMER = 'ava.assist@example.com';
const SUBJECT = 'Your installation date';
const NSW_SUBJECT = 'Welcome to Bluven in New South Wales';
let orderUrl = '';

/** What the job needs, with where it is. */
const needs = (page: Page) => page.locator('#equipment');
/** Who checked the list, what the assistant read in the quote and what left the warehouses: folded away under the list. */
async function goodsRecord(page: Page) {
  const record = page.locator('section').filter({ has: page.getByText('Records of the goods', { exact: true }) });
  await record.getByText('Records of the goods', { exact: true }).click();
  return record;
}

test('an administrator gives one state a welcome text of its own', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'admin');
  await page.goto('/settings/operations');
  const nsw = page.locator('details').filter({ hasText: 'Subject for NSW' });
  await expect(nsw.getByText('Uses the text above')).toBeVisible();
  await nsw.locator('summary').click();
  // Half a text is no text: a subject without the text is refused.
  await nsw.getByLabel('Subject for NSW').fill(NSW_SUBJECT);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(nsw.getByText('Enter the text, or clear the subject to use the general welcome.')).toBeVisible();
  await nsw.getByLabel('Text for NSW').fill('Hi {{first_name}},\n\nThank you for your order {{order_no}}. In New South Wales the next step is the application to your network.\n\nBluven Operations');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(nsw.getByText('Has its own text')).toBeVisible();
  await expect(page.locator('details').filter({ hasText: 'Subject for VIC' }).getByText('Uses the text above')).toBeVisible();
  await context.close();
});

test('an administrator sets how long a wait may last, and the order that waits to be accepted says by when', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'admin');
  await page.goto('/settings/operations');
  const waits = page.locator('#waits');
  await expect(waits.getByText('How long a wait may last')).toBeVisible();
  const accept = waits.getByLabel('Operations accepts or refuses a pushed order within');
  await expect(accept).toHaveValue('2');
  await expect(waits.getByLabel('A connection approval that is applied for comes within')).toHaveValue('10');
  // No wait is without an end: a limit is a whole number of working days.
  await accept.fill('0');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(waits.getByText('Enter a whole number of working days between 1 and 90.')).toBeVisible();
  await accept.fill('4');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(accept).toHaveValue('4');
  await context.close();

  // The order the assistant read is waiting to be accepted: operations' list says by when.
  const ops = await signIn(browser, 'ops');
  await ops.page.goto('/ops');
  const by = ops.page.getByRole('row').filter({ hasText: 'Ava Assist' }).getByText(/^To be accepted by \d+ \w+ \d{4}$/);
  await expect(by).toBeVisible();
  await expect(by).not.toHaveClass(/text-red-700/);
  await ops.context.close();
});

test('operations connect a mailbox of their own and write to the customer from the order', async ({ browser }) => {
  // The stand-in for Zoho has one mailbox. The salesperson who had it gives it up first.
  const sam = await signIn(browser, 'sam');
  await sam.page.goto('/account/email');
  sam.page.on('dialog', (d) => d.accept());
  await sam.page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(sam.page.getByRole('heading', { name: 'No mailbox connected' })).toBeVisible();
  await sam.context.close();

  const { context, page } = await signIn(browser, 'ops');
  // Operations find their mailbox under their name, whether or not an order is with them.
  await page.locator('header summary').click();
  await page.getByRole('link', { name: 'Mailbox', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Connect Zoho Mail' })).toBeVisible();
  await page.goto('/ops');
  await page.getByRole('row').filter({ hasText: 'Ava Assist' }).getByRole('link', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Accept order' }).click();
  const accept = page.getByRole('dialog');
  await accept.getByLabel(/^The deposit of .* has arrived in the account$/).check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  // Its list was written from the quote, and nothing is ordered before it was looked over.
  await expectStage(page, 'Not ordered yet');
  await expect(page.getByText('The list is to be checked against the quote', { exact: true }).first()).toBeVisible();
  orderUrl = page.url().split('#')[0]!;

  // The installation is in New South Wales: the welcome that was written is that state's.
  await page.goto(`${orderUrl}?tab=email`);
  const notices = page.locator('section').filter({ has: page.getByRole('heading', { name: 'E-mails to the customer' }) });
  await notices.getByText('Read it').click();
  await expect(notices.getByText(NSW_SUBJECT)).toBeVisible();
  await expect(notices.getByText('In New South Wales the next step is the application to your network.', { exact: false })).toBeVisible();

  // Without a mailbox the order offers the way to connect one.
  const mail = page.locator('#mail');
  await expect(mail.getByRole('button', { name: 'Write an email' })).toHaveCount(0);
  await mail.getByRole('link', { name: 'Connect your mailbox' }).click();
  await page.getByRole('link', { name: 'Connect Zoho Mail' }).click();
  await page.waitForURL(/\/account\/email\?connected=1/);
  await expect(page.getByRole('heading', { name: E2E.mailbox })).toBeVisible();
  await expect(page.getByText('Only e-mail with customers whose order operations has accepted', { exact: false })).toBeVisible();
  // What the mailbox already holds is looked through once, before anything new is written.
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, failed: 0 });

  // A link from before the page had sections still finds the correspondence.
  await page.goto(`${orderUrl}#mail`);
  await page.waitForURL(/\?tab=email#mail$/);
  const before = (await sentByCrm()).length;
  await mail.getByRole('button', { name: 'Write an email' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(CUSTOMER);
  await dialog.getByLabel('Subject', { exact: true }).fill(SUBJECT);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Hi Ava,\n\nWould the 14th suit you for the installation?\n\nOlly');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const written = mail.locator('li').filter({ hasText: SUBJECT }).first();
  await expect(written.getByText('From operations')).toBeVisible();
  await expect(written.getByText('Would the 14th suit you for the installation?')).toBeVisible();
  const sent = await sentByCrm();
  expect(sent).toHaveLength(before + 1);
  expect(sent.at(-1)).toMatchObject({ to: [CUSTOMER], subject: SUBJECT, replyTo: null });
  await context.close();
});

test('the customer’s answer arrives on the order, and operations answer it from there', async ({ browser }) => {
  const received = await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({ from: CUSTOMER, fromName: 'Ava Assist', subject: `Re: ${SUBJECT}`, inReplyToSubject: SUBJECT, html: '<div>Hi Olly,</div><div>The 14th is fine. Mornings please.</div>' }),
  });
  expect(received.status).toBe(200);
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, failed: 0 });

  const { context, page } = await signIn(browser, 'ops');
  // Operations is told in the CRM, with the way to the order as they see it.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications/ }).click();
  await page.getByRole('link', { name: /email from Ava Assist/ }).first().click();
  await page.waitForURL(/\/ops\/orders\/ord_\w+\?tab=email#mail$/);

  const mail = page.locator('#mail');
  const answer = mail.locator('li').filter({ hasText: `Re: ${SUBJECT}` }).first();
  await expect(answer.getByText('From the customer')).toBeVisible();
  await expect(answer.getByText('The 14th is fine. Mornings please.')).toBeVisible();
  await shot(page, '25-ops-email');

  await answer.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(CUSTOMER);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Thank you, Ava. The morning of the 14th it is.');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const sent = await sentByCrm();
  // Sent as an answer to the customer's message, so both mail programs keep the thread together.
  expect(sent.at(-1)).toMatchObject({ to: [CUSTOMER], subject: `Re: ${SUBJECT}` });
  expect(sent.at(-1)!.replyTo).not.toBeNull();
  await context.close();

  // A manager reads the same correspondence on the order, and sees who wrote what.
  const salesUrl = orderUrl.replace('/ops/orders/', '/orders/');
  const manager = await signIn(browser, 'manager');
  await manager.page.goto(`${salesUrl}?tab=email`);
  await expect(manager.page.getByText(`Re: ${SUBJECT}`).filter({ visible: true }).first()).toBeVisible();
  await expect(manager.page.getByText('From Olly Ops to', { exact: false }).first()).toBeVisible();
  await manager.context.close();

  // The salesperson does not: what operations and the customer write to each other is not theirs to follow.
  const sam = await signIn(browser, 'sam');
  await sam.page.goto(`${salesUrl}?tab=email`);
  const sections = sam.page.getByRole('navigation', { name: 'Sections' });
  await expect(sections.getByRole('link', { name: 'Email' })).toHaveAttribute('aria-current', 'page');
  await expect(sam.page.getByText(SUBJECT, { exact: false })).toHaveCount(0);
  await expect(sam.page.getByText('From Olly Ops to', { exact: false })).toHaveCount(0);
  // Nor is there an Operations tab, or the welcome operations sent, on the timeline.
  await sam.page.goto(salesUrl);
  await expect(sections.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(sections.getByRole('link', { name: 'Operations' })).toHaveCount(0);
  await expect(storyLine(sam.page, 'Accepted by operations')).toBeVisible();
  await expect(sam.page.getByText(NSW_SUBJECT, { exact: false })).toHaveCount(0);
  await sam.context.close();
});

test('accepting the order wrote the job’s list from the quote, and operations check it', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(orderUrl);
  // Until the list is checked nobody is booked: the line of the installation says so, and has no button yet.
  await expect(jobLine(page, 'install').getByText('Booked once the goods are here')).toBeVisible();
  await expect(jobLine(page, 'install').getByRole('button')).toHaveCount(0);
  await expect(jobLine(page, 'goods').getByText('Check the list against the quote')).toBeVisible();
  await jobLine(page, 'goods').getByRole('link', { name: 'See the goods' }).click();

  // The list is what the quote lists, to be checked before anything is ordered or booked.
  const list = needs(page);
  await expect(list.getByRole('heading', { name: 'What this job needs' })).toBeVisible();
  await expect(list.getByText('List to check', { exact: true })).toBeVisible();
  await expect(list.getByText('Check this list against the quote')).toBeVisible();
  await expect(list.getByText('15 × Mono 440W solar panels', { exact: true })).toBeVisible();
  await expect(list.getByText('Not matched to the catalogue yet')).toBeVisible();
  await expect(list.getByText('1 × Backup circuit for the fridge', { exact: true })).toBeVisible();
  await expect(list.getByText('1 × Freight', { exact: true })).toBeVisible();
  await expect(list.getByRole('link', { name: /^Order/ })).toHaveCount(0);
  const record = await goodsRecord(page);
  await expect(record).toContainText('The assistant read the quote');
  // The number beside "Purchasing" on the menu is the jobs something can be ordered for. This one is not among
  // them until its list is checked.
  const toOrder = async () => Number((await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Purchasing/ }).innerText()).replace(/\D/g, '') || '0');
  const before = await toOrder();

  await list.getByRole('button', { name: 'The list is right' }).click();
  await expect(list.getByText('List to check', { exact: true })).toHaveCount(0);
  await expect(list.getByText('To order', { exact: true })).toBeVisible();
  await expect.poll(toOrder).toBe(before + 1);
  // Work and fees are nothing to bring, so they are folded away once the list is checked.
  await expect(list.getByText('Work and fees on the quote: 2 lines')).toBeVisible();

  // One click too many: the check is taken back, and the list waits to be checked as it did.
  await expect(record.getByText(/^List checked against the quote on .+ by Olly Ops\.$/)).toBeVisible();
  await shot(page, '80-list-check-can-be-taken-back');
  page.once('dialog', (dialog) => void dialog.accept());
  await record.getByRole('button', { name: 'Not checked after all' }).click();
  await expectSaid(page, 'The list is to be checked again.');
  await expect(list.getByText('List to check', { exact: true })).toBeVisible();
  await expect.poll(toOrder).toBe(before);
  await expect(list.getByText('Check this list against the quote')).toBeVisible();
  await expect(record.getByRole('button', { name: 'Not checked after all' })).toHaveCount(0);
  await list.getByRole('button', { name: 'The list is right' }).click();
  await expect(list.getByText('List to check', { exact: true })).toHaveCount(0);
  await expect(list.getByText('To order', { exact: true })).toBeVisible();

  // Read again, which asks first, as what was read before is replaced. The quote says the same: the list stays checked.
  const asked: string[] = [];
  page.once('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  await record.getByRole('button', { name: 'Read it again' }).click();
  expect(asked.join()).toContain('takes the place of what it read before');
  await expect(record.getByText('Read: 3 items.')).toBeVisible();
  await expect(list.getByText('Check this list against the quote')).toHaveCount(0);
  await context.close();

  // None of it is the salesperson's to see.
  const sam = await signIn(browser, 'sam');
  await sam.page.goto(orderUrl.replace('/ops/orders/', '/orders/'));
  await expect(sam.page.getByText('Mono 440W solar panels')).toHaveCount(0);
  await sam.context.close();
});

test('a number on the list that differs from the quote is set back to the quote’s from the list', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`${orderUrl}?tab=goods`);
  const list = needs(page);
  const panels = (n: number) => `${n} × Mono 440W solar panels`;

  // One panel more than the quote has. The line keeps the quote's words: they are not offered for change.
  await (await openMore(page, 'More on Mono 440W solar panels')).getByRole('button', { name: 'Change' }).click();
  const change = page.getByRole('dialog');
  await expect(change.getByText('A line from the quote keeps the quote’s words.')).toBeVisible();
  await expect(change.getByLabel('Description')).toHaveCount(0);
  await change.getByLabel('How many the job needs').fill('16');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expect(list.getByText(panels(16), { exact: true })).toBeVisible();

  // The records under the list say where the two differ, and the list is not held up again: operations made the change.
  const differ = (await goodsRecord(page)).getByText('Where the quote reads differently', { exact: true }).locator('..');
  const row = differ.getByRole('listitem').filter({ hasText: 'Mono 440W solar panels: 15 on the quote, 16 on the list' });
  await expect(row).toBeVisible();
  await expect(list.getByText('Check this list against the quote')).toHaveCount(0);
  await row.getByRole('button', { name: 'Set to 15' }).click();
  await expect(list.getByText(panels(15), { exact: true })).toBeVisible();
  await expect(page.getByText('Where the quote reads differently', { exact: true })).toHaveCount(0);
  await context.close();
});

test('goods that are not in the catalogue yet are matched where they are ordered, and can be ticked then', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto('/ops/purchasing');
  const row = page.getByRole('row').filter({ hasText: 'Mono 440W solar panels' });
  await expect(row.getByRole('checkbox')).toBeDisabled();
  await expect(row).toContainText('To tick it, first say which entry of the catalogue it is.');
  await shot(page, '29-match-where-ordered');

  await row.getByRole('button', { name: 'Match' }).click();
  const dialog = page.getByRole('dialog');
  // The catalogue has other goods to choose from. This one is new, and what the quote calls it is filled in.
  await expect(dialog.getByLabel('Catalogue entry')).toBeVisible();
  await dialog.getByText('Not in the catalogue yet? Add it here').click();
  await expect(dialog.getByLabel('Make and model')).toHaveValue('Mono 440W solar panels');
  await expect(dialog.getByLabel('Kind')).toHaveValue('PANEL');
  await dialog.getByLabel('Price of one, without GST ($)').fill('145');
  await dialog.getByRole('button', { name: 'Add and match' }).click();
  await expect(dialog).toBeHidden();

  await row.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Enter a purchase order for the ticked lines' }).click();
  await expect(page).toHaveURL(/\/ops\/purchasing\/new\?need=/);
  await expect(page.getByRole('row').filter({ hasText: 'Mono 440W solar panels' }).getByRole('checkbox')).toBeChecked();
  await context.close();
});

test('what comes onto the shelves is kept for the job that waits, and a person can still decide', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`${orderUrl}?tab=goods`);
  const panels = needs(page).getByRole('listitem').filter({ has: page.getByText('15 × Mono 440W solar panels', { exact: true }) });
  const counted = (n: string) => page.getByRole('textbox', { name: 'Counted: Mono 440W solar panels' }).fill(n);
  /** The item's row on the warehouse page: on record, held for jobs, free. */
  const shelf = () => page.getByRole('row').filter({ has: page.getByRole('textbox', { name: 'Counted: Mono 440W solar panels' }) }).getByRole('cell');
  /** To the shelves, by the entry for the stock on the menu. */
  const toTheShelves = async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stock', exact: true }).click();
    await page.getByRole('main').getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Main warehouse', exact: true }) }).getByRole('link', { name: 'Open and count' }).click();
  };

  // Nothing of it is in stock yet: all fifteen are missing, and the one thing to do is to order them.
  await expect(panels.getByText('15 missing')).toBeVisible();
  const order = page.locator('#outlook').getByRole('link', { name: 'Order what is missing' });
  await expect(order).toHaveAttribute('href', /\/ops\/purchasing\/new\?need=/);
  await expect(panels.getByRole('button', { name: /^(Take|Bring) / })).toHaveCount(0);
  await toTheShelves();
  await counted('6');
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(page.getByText('1 item counted. 1 differed from the record, which now reads as counted.')).toBeVisible();
  // Six came onto the shelf, and the job that waits for them has them at once: nobody had to take them.
  await expect(shelf().nth(2)).toHaveText('6');
  await expect(shelf().nth(3)).toHaveText('6');
  await expect(shelf().nth(4)).toHaveText('0');

  // Where goods wait to be ordered, only what stock does not cover is left: nobody orders what is already there.
  await page.goto('/ops/purchasing');
  const row = page.getByRole('row').filter({ hasText: 'Mono 440W solar panels' });
  await expect(row.getByRole('cell').last()).toHaveText('9');

  // The job's line says where its six are, and the job's own timeline that the CRM kept them.
  await page.goto(`${orderUrl}?tab=goods`);
  await expect(panels.getByText('6 on the shelf at Main warehouse')).toBeVisible();
  await expect(panels.getByText('9 missing')).toBeVisible();
  await expect(order).toBeVisible();
  await expect(panels.getByRole('button', { name: /^(Take|Bring) / })).toHaveCount(0);
  await shot(page, '61-stock-kept-for-the-job');
  await page.goto(`${orderUrl}?tab=history`);
  await expect(storyLine(page, 'Stock kept for the job')).toContainText('Kept at Main warehouse: 6 × Mono 440W solar panels');

  // A later count finds four. They may have gone to the customer with the electrician, or be gone: the CRM asks.
  await toTheShelves();
  await counted('4');
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(page.getByText(/^6 are held here for NSW-/)).toBeVisible();
  await expect(page.getByText('Or, if none of them went to a customer, tick this and count again.')).toBeVisible();
  // The sentence stands under the item's name and leaves the count where it was: still in sight, to be put right.
  await expect(page.getByRole('textbox', { name: 'Counted: Mono 440W solar panels' })).toBeInViewport();
  await shot(page, '71-count-below-what-is-held');
  await page.getByLabel(/^None of them went to a customer/).check();
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(page.getByText(/Kept for jobs but not on the shelf: 2\. Those jobs are told/)).toBeVisible();
  await expect(shelf().nth(2)).toHaveText('4');
  await expect(shelf().nth(3)).toHaveText('4');
  // The job is told, and eleven are missing.
  await page.goto(`${orderUrl}?tab=goods`);
  await expect(panels.getByText('4 on the shelf at Main warehouse')).toBeVisible();
  await expect(panels.getByText('11 missing')).toBeVisible();
  // The two turn up after all: counted again, they go straight back to the job.
  await toTheShelves();
  await counted('6');
  await page.getByRole('button', { name: 'Save the count' }).click();
  await expect(shelf().nth(3)).toHaveText('6');

  // A person can take the line into their own hands: four from the shelf, and the CRM leaves it at that.
  await page.goto(`${orderUrl}?tab=goods`);
  await expect(panels.getByText('6 on the shelf at Main warehouse')).toBeVisible();
  await panels.getByRole('button', { name: 'Change source' }).click();
  const change = page.getByRole('dialog');
  const byItself = change.getByLabel('What is free is kept for this job by itself');
  const fromMain = change.getByLabel(/^On the shelf at Main warehouse/);
  await expect(byItself).toBeChecked();
  await expect(fromMain).toBeHidden();
  await change.getByLabel('I say how many, and from where').check();
  await expect(change.getByText('0 free, besides the 6 this job has')).toBeVisible();
  await expect(fromMain).toHaveValue('6');
  await fromMain.fill('4');
  await expectNothingCutOff(change);
  await shot(page, '72-stock-by-hand');
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(panels.getByText('4 on the shelf at Main warehouse')).toBeVisible();
  const byHand = panels.getByText('Where they come from was set by hand, so nothing is kept by itself.');
  await expect(byHand).toBeVisible();
  // The two it let go stay free beside it, and one click takes them again.
  await panels.getByRole('button', { name: 'Take 2 from Main warehouse' }).click();
  await expect(panels.getByText('6 on the shelf at Main warehouse')).toBeVisible();
  // Handed back to the CRM, the line follows the stock again.
  await panels.getByRole('button', { name: 'Change source' }).click();
  await byItself.check();
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expect(byHand).toHaveCount(0);
  await expect(panels.getByText('6 on the shelf at Main warehouse')).toBeVisible();
  await page.goto('/ops/purchasing');
  const toOrder = page.getByRole('row').filter({ hasText: 'Mono 440W solar panels' }).getByRole('cell').last();
  await expect(toOrder).toHaveText('9');

  // Two more stand on the shelf from before the CRM kept stock by itself: no step has looked at them. The background
  // process finds them within minutes, so that they are not ordered a second time. Nobody has to press anything.
  runScript('shelve-unseen.ts', ['Mono 440W solar panels', 'Main warehouse', '2']);
  expect(runScript<{ kept: number }>('serve-jobs.ts', [])).toMatchObject({ kept: 2 });
  await page.reload();
  await expect(toOrder).toHaveText('7');
  await context.close();
});

test('the welcome goes out by itself, and the order shows it without being reloaded', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`${orderUrl}?tab=email`);
  const notices = page.locator('section').filter({ has: page.getByRole('heading', { name: 'E-mails to the customer' }) });
  await expect(notices.getByText('On its way')).toBeVisible();
  // It waits ten minutes after the acceptance, which can be taken back meanwhile: then it does not go.
  await expect(notices.getByText(/^Goes out .+\. Until then the step it follows can be taken back, and it does not go\./)).toBeVisible();
  await shot(page, '19-welcome-waiting');

  // Eleven minutes on, it is due.
  const run = runScript<{ sent: number; waiting: number; stopped: number }>('send-notices.ts', ['11']);
  expect(run.sent).toBeGreaterThan(0);
  expect(run).toMatchObject({ waiting: 0, stopped: 0 });
  expect(await sentByCrm()).toContainEqual(expect.objectContaining({ to: [CUSTOMER], subject: NSW_SUBJECT }));
  // The invoice of the job that was closed in journey.spec.ts has been waiting for a mailbox: it goes out with its file.
  expect(await sentByCrm()).toContainEqual(expect.objectContaining({ to: ['jane.smith@example.com'], subject: expect.stringMatching(/^Your Bluven tax invoice INV-\d{4}-00002$/), attachments: [expect.stringMatching(/^INV-\d{4}-00002\.pdf$/)] }));
  // Nobody touches the page: it brings itself up to date.
  await expect(notices.getByText('Sent', { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect(notices.getByText('On its way')).toHaveCount(0);
  await context.close();
});

test('a salesperson with orders under way is deleted once a colleague takes them over', async ({ browser }) => {
  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/users');
  const sam = admin.page.getByRole('row').filter({ hasText: 'sam@bluven.test' });
  await sam.getByRole('button', { name: 'Delete' }).click();
  const dialog = admin.page.getByRole('dialog', { name: 'Delete Sam Sales?' });
  const successor = dialog.getByLabel(/^Who takes over their \d+ unfinished orders?\?$/);
  await expect(successor).toBeVisible();
  // Without a choice nobody is deleted.
  await dialog.getByRole('button', { name: 'Delete user' }).click();
  await expect(dialog.getByText('Choose who takes them over.')).toBeVisible();
  await successor.selectOption({ label: 'Alex Sales' });
  await shot(admin.page, '18-delete-user-with-orders');
  await dialog.getByRole('button', { name: 'Delete user' }).click();
  await expect(admin.page.getByRole('cell', { name: 'sam@bluven.test' })).toHaveCount(0);
  // The orders Sam finished keep the name, but there is nothing left to pass on.
  await admin.page.goto('/team');
  await expect(admin.page.getByRole('cell', { name: 'Alex Sales' })).toBeVisible();
  await expect(admin.page.getByRole('cell', { name: /Sam Sales/ })).toHaveCount(0);
  await admin.context.close();

  const alex = await signIn(browser, 'alex');
  await alex.page.goto(orderUrl.replace('/ops/orders/', '/orders/'));
  await expect(alex.page.getByRole('heading', { name: 'Ava Assist' }).first()).toBeVisible();
  await alex.context.close();
});
