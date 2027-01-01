import { expect, test, type Page } from '@playwright/test';
import { E2E, modelEnv } from '../env';
import { messageText, openTab, pdf, readMailboxes, runScript, sentByCrm, shot, signIn, state, writeMessage } from './helpers';

// The assistant, against a stand-in for the language model: a summary and a suggestion taken
// over, a bill recognised, filed and read, a reply drafted and sent by a person, the brief for
// operations and what the accepted quote lists, and the administrator's page. The job's list
// written from that reading when operations accept the order is in with-operations.spec.ts.
test.describe.configure({ mode: 'serial' });

const lead = { externalId: 'ai-1', firstName: 'Ava', lastName: 'Assist', phone: '0414 555 666', email: 'ava.assist@example.com', address: '8 Summary St', suburb: 'Epping', state: 'NSW', postcode: '2121', components: ['Solar', 'Battery'], notes: 'North-facing tiled roof' };
let orderUrl = '';

/** One round of the assistant's background work. `later` runs it as if three minutes had passed. */
const assistantWork = (later = false) => runScript<{ briefs: number; quotes: number; attachments: number; bills: number; summaries: number; failed: number; setupProblem: string | null }>('assistant-work.ts', later ? ['--later'] : []);
/** Lets the assistant finish whatever earlier tests of this run left for it, so that what follows is about this order alone. */
function catchUp(): void {
  for (let round = 0; round < 12; round++) {
    const done = assistantWork(true);
    if (done.briefs + done.quotes + done.attachments + done.bills + done.summaries + done.failed === 0) return;
  }
  throw new Error('The assistant did not get through its background work.');
}
const modelRequests = async () => (await (await fetch(`${E2E.modelUrl}/__test/requests`)).json()) as { kind: string; model: string; effort: string | null; files: string[]; text: string }[];

const card = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

test('a summary is written on request, and a detail it found is taken over into the property', async ({ browser }) => {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [lead] }) });
  expect(res.status).toBe(200);
  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ }).click();
  await manager.page.getByLabel('Select Ava Assist').check();
  const sam = (await manager.page.getByLabel('Assign selected to').locator('option').allTextContents()).find((text) => text.startsWith('Sam Sales'))!;
  await manager.page.getByLabel('Assign selected to').selectOption({ label: sam });
  await manager.page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.page.getByLabel('Select Ava Assist')).toHaveCount(0);
  await manager.context.close();

  const { context, page } = await signIn(browser, 'sam');
  await page.getByRole('link', { name: 'Ava Assist' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  orderUrl = page.url().split('?')[0]!;

  const summary = page.locator('#summary');
  await expect(summary).toContainText('No summary yet');
  await summary.getByRole('button', { name: 'Write a summary' }).click();
  await expect(summary).toContainText('New enquiry for solar and a battery; nobody has spoken to the customer yet.');
  await expect(summary).toContainText('Next: Call the customer and ask for a recent electricity bill.');
  await expect(summary).toContainText('Whether the tiled roof is suitable');
  // It says who wrote it, and that it can be wrong.
  await expect(summary).toContainText('Written by AI');
  await expect(summary).toContainText('at Sam Sales’s request');
  await expect(summary).toContainText('It can be wrong');

  // The property has no roof on record; the summary found one, and a person decides to use it.
  await expect(summary).toContainText('Roof: Tile');
  await shot(page, '17-summary');
  await summary.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(summary.getByRole('button', { name: 'Use', exact: true })).toHaveCount(0);
  const property = card(page, 'Property');
  await expect(property).toContainText('Tile');
  await expect(property).toContainText('from the summary');

  // Only this order went to the model, without the customer's phone number or e-mail address.
  const requests = await modelRequests();
  const asked = requests.filter((r) => r.kind === 'summary');
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ model: 'gemini-4-hydrogen', effort: 'medium', files: [] });
  expect(asked[0]!.text).toContain('Ava Assist');
  expect(asked[0]!.text).toContain('North-facing tiled roof');
  expect(asked[0]!.text).not.toContain('ava.assist@example.com');
  expect(asked[0]!.text).not.toContain('0414');
  expect(asked[0]!.text).not.toContain('Mia Mailer');

  // Sam takes the job up: from here on things can be filed on it and written from it.
  await page.getByLabel('Lead source').selectOption({ label: 'Bluven website' });
  await page.getByRole('button', { name: 'Open job' }).click();
  await expect(page.locator('h1')).toContainText('Qualifying');
  await context.close();
});

test('a bill sent by e-mail is recognised, filed with one click and read', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  // The mailbox may have been connected by an earlier test of this run.
  await page.goto('/account/email');
  const connect = page.getByRole('link', { name: 'Connect Zoho Mail' });
  if (await connect.isVisible()) {
    await connect.click();
    await page.waitForURL(/\/account\/email\?connected=1/);
  }

  catchUp();
  await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({ from: lead.email, fromName: 'Ava Assist', subject: 'My electricity bill', html: '<p>Here is my latest bill.</p>', attachments: [{ name: 'scan0001.pdf', base64: pdf('AGL bill for Ava').toString('base64') }] }),
  });
  expect(readMailboxes()).toMatchObject({ stored: 1, failed: 0 });
  // The assistant looks at the attachment; nothing is filed yet.
  expect(assistantWork()).toMatchObject({ attachments: 1, bills: 0, failed: 0, setupProblem: null });

  await page.goto(`${orderUrl}?tab=email`);
  const message = page.locator('li').filter({ hasText: 'My electricity bill' }).first();
  await expect(message).toContainText('AI: Looks like: Electricity bill · AGL electricity bill for August to October 2026');
  const choice = message.getByLabel('Folder for scan0001.pdf');
  await expect(choice.locator('option:checked')).toHaveText('Electricity bill');
  // What else came in during this run may lie over the corner the button is in: closed first, as a person would.
  await page.addLocatorHandler(page.getByRole('region', { name: 'New notifications' }), (notices) => notices.getByRole('button', { name: /^Close (them all|this notice)$/ }).last().click());
  await message.getByRole('button', { name: 'File', exact: true }).click();
  await expect(message.getByText('Filed as Electricity bill')).toBeVisible();

  // Once it is in the bill folder it is read.
  expect(assistantWork()).toMatchObject({ attachments: 0, bills: 1, failed: 0 });
  await page.goto(orderUrl);
  const bills = page.locator('#bills');
  await expect(bills).toContainText('Read by AI');
  await expect(bills).toContainText('AGL');
  await expect(bills).toContainText('1656 kWh · 18 kWh a day');
  await expect(bills).toContainText('$612.40');
  await expect(bills).toContainText('1 Aug 2026 to 31 Oct 2026');
  await expect(bills).toContainText('Filled in on the property from this bill: NMI, retailer');
  const property = card(page, 'Property');
  await expect(property).toContainText('41031234567');
  await expect(property).toContainText('from the bill');
  await expect(page.getByText('Electricity bill read: scan0001.pdf')).toBeVisible();
  await shot(page, '18-bill');

  const requests = await modelRequests();
  expect(requests.filter((r) => r.kind === 'attachment' && r.files.includes('document:scan0001.pdf'))).toEqual([expect.objectContaining({ effort: 'low' })]);
  expect(requests.filter((r) => r.kind === 'bill' && r.files.includes('document:scan0001.pdf'))).toHaveLength(1);
  await context.close();
});

test('a reply is drafted, then read, changed and sent by the salesperson', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=email`);
  const before = (await sentByCrm()).length;
  const message = page.locator('li').filter({ hasText: 'My electricity bill' }).first();
  await message.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  const body = dialog.getByLabel('Message', { exact: true });
  await expect(body).toHaveText('');
  await dialog.getByLabel(/Draft with AI/).fill('The battery is $8,900 extra');
  await dialog.getByRole('button', { name: 'Write a draft' }).click();
  await expect(body).toHaveText(/Thanks for the bill, that is all I need for the design\. The battery is \$8,900 extra\./);
  await expect(dialog.getByText('Draft written by AI')).toBeVisible();
  // Nothing has gone out: a draft is only a draft.
  expect(await sentByCrm()).toHaveLength(before);

  // The salesperson fills in what the draft left open, and sends it.
  const draft = await messageText(body);
  expect(draft).toContain('[installation date]');
  await writeMessage(body, draft.replace('[installation date]', '3 December'));
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const sent = await sentByCrm();
  expect(sent).toHaveLength(before + 1);
  expect(sent.at(-1)).toMatchObject({ to: [lead.email], subject: 'Re: My electricity bill' });
  expect(sent.at(-1)!.replyTo).not.toBeNull();
  expect(sent.at(-1)!.content).toContain('We can install on 3 December.');

  const asked = (await modelRequests()).filter((r) => r.kind === 'reply');
  expect(asked).toHaveLength(1);
  expect(asked[0]!.text).not.toContain('Mia Mailer');
  expect(asked[0]!.text).toContain('## The customer\'s message to answer');
  expect(asked[0]!.text).toContain('Here is my latest bill.');
  expect(asked[0]!.text).toContain('## What the salesperson wants to say\nThe battery is $8,900 extra');
  await context.close();
});

test('operations get a brief with the order', async ({ browser }) => {
  const orderId = orderUrl.split('/').pop()!;
  expect(runScript('push-order.ts', [orderId])).toMatchObject({ version: 1 });

  // Straight after the push the brief is on its way.
  const ops = await signIn(browser, 'ops');
  await ops.page.goto(`/ops/orders/${orderId}`);
  const brief = ops.page.locator('#brief');
  await expect(brief).toContainText('The brief is being written');
  // So is the reading of the quote the customer accepted.
  const quoteLists = ops.page.locator('#quote-lists');
  await expect(quoteLists).toContainText('The quote has not been read.');
  await expect(quoteLists).toContainText('The assistant reads it within a few minutes of the push.');

  // The customer wrote since the summary: it is rewritten too, without anyone asking.
  const quotesBefore = (await modelRequests()).filter((r) => r.kind === 'quote').length;
  expect(assistantWork(true)).toMatchObject({ briefs: 1, quotes: 1, summaries: 1, failed: 0 });
  await ops.page.reload();
  // Before accepting, operations see what the customer bought, as the quote lists it.
  await expect(quoteLists).toContainText('Read by AI');
  await expect(quoteLists.getByRole('listitem').filter({ hasText: '15 × Mono 440W solar panels' })).toContainText('Not in the catalogue');
  await expect(quoteLists.getByRole('listitem').filter({ hasText: '1 × Backup circuit for the fridge' })).toContainText('Work on site');
  await expect(quoteLists.getByRole('listitem').filter({ hasText: '1 × Freight' })).toContainText('Fee on the quote');
  await expect(quoteLists.getByRole('link', { name: 'Open the quote' })).toBeVisible();
  // What was sent: the file of the quote version the customer accepted, by its name.
  const quoteReads = (await modelRequests()).filter((r) => r.kind === 'quote');
  expect(quoteReads).toHaveLength(quotesBefore + 1);
  expect(quoteReads.at(-1)!.files).toHaveLength(1);
  expect(quoteReads.at(-1)!.text).toContain('File name: <<<proposal.pdf>>>');
  await expect(brief).toContainText('Written by AI');
  await expect(brief).toContainText('Ava Assist bought a 6.6 kW solar system for her house in Epping.');
  await expect(brief).toContainText('About 18 kWh a day according to the AGL bill');
  await expect(brief).toContainText('To check before booking');
  await expect(brief).toContainText('Supply phase is not recorded');
  await shot(ops.page, '19-brief');
  // Operations also read the summary, and can have it written again. What the bill says they only read.
  await ops.page.goto(`/ops/orders/${orderId}?tab=customer`);
  await expect(ops.page.locator('#summary')).toContainText('automatically, after the customer wrote');
  await expect(ops.page.locator('#summary').getByRole('button')).toHaveText(['Write again']);
  await expect(ops.page.locator('#bills')).toContainText('41031234567');
  await expect(ops.page.locator('#bills').getByRole('button')).toHaveCount(0);
  await ops.page.goto(`/ops/orders/${orderId}`);
  // They can have the brief written again.
  await brief.getByRole('button', { name: 'Write again' }).click();
  await expect(brief.getByRole('button', { name: 'Write again' })).toBeEnabled();
  expect((await modelRequests()).filter((r) => r.kind === 'brief' && r.text.includes('Ava Assist'))).toHaveLength(2);
  await ops.context.close();

  const sam = await signIn(browser, 'sam');
  await sam.page.goto(`${orderUrl}?tab=handoff`);
  await expect(sam.page.locator('#brief')).toContainText('Ava Assist bought a 6.6 kW solar system');
  await sam.context.close();
});

test('while the assistant writes, the rest of the order can be opened, and the summary shows when it is written', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(orderUrl);
  const summary = page.locator('#summary');
  const writing = summary.getByRole('button', { name: 'Working…' });
  // The last one was written without anyone asking.
  await expect(summary).not.toContainText('at Sam Sales’s request');
  const before = (await modelRequests()).filter((r) => r.kind === 'summary').length;
  // The service takes its time, as the real one does with a summary: about half a minute.
  await fetch(`${E2E.modelUrl}/__test/hold`, { method: 'POST' });
  try {
    await summary.getByRole('button', { name: 'Write again' }).click();
    await expect(writing).toBeDisabled();
    await expect.poll(async () => (await modelRequests()).filter((r) => r.kind === 'summary').length).toBe(before + 1);

    // Meanwhile the e-mail with the customer can be read …
    await openTab(page, 'Email');
    await expect(page.getByText('My electricity bill').filter({ visible: true }).first()).toBeVisible();
    // … and back on the overview it is still being written, so nobody asks for it a second time.
    await openTab(page, 'Overview');
    await expect(writing).toBeDisabled();
    await expect(summary).not.toContainText('at Sam Sales’s request');
  } finally {
    await fetch(`${E2E.modelUrl}/__test/release`, { method: 'POST' });
  }
  // Once it is written it is there, without loading the page again.
  await expect(summary).toContainText('at Sam Sales’s request');
  await expect(summary.getByRole('button', { name: 'Write again' })).toBeEnabled();
  expect((await modelRequests()).filter((r) => r.kind === 'summary')).toHaveLength(before + 1);
  await context.close();
});

test('the administrator decides what it does by itself, and managers see what it used', async ({ browser }) => {
  const sam = await signIn(browser, 'sam');
  expect((await sam.page.goto('/settings/assistant'))!.status()).toBe(404);
  await sam.context.close();

  const manager = await signIn(browser, 'manager');
  await manager.page.goto('/settings/assistant');
  await expect(manager.page.getByRole('heading', { name: 'AI assistant' })).toBeVisible();
  // The service and the model in use, as the server is set up.
  await expect(manager.page.getByText('Google Gemini', { exact: true })).toBeVisible();
  await expect(manager.page.getByText('gemini-4-hydrogen', { exact: true })).toBeVisible();
  const usage = manager.page.locator('section').filter({ has: manager.page.getByRole('heading', { name: 'Use in the last 30 days' }) });
  // The second column is the number of requests: every kind of work was done at least once in this run.
  for (const work of ['Order summaries', 'Reply drafts', 'Recognising e-mail attachments', 'Reading electricity bills', 'Briefs for operations', 'Reading accepted quotes']) {
    await expect(usage.locator('tr').filter({ hasText: work }).locator('td').nth(1)).toHaveText(/^[1-9]/);
  }
  await expect(usage.locator('tr').filter({ hasText: 'All together' })).toContainText('about US$');
  // A manager reads; only an administrator changes.
  await expect(manager.page.getByLabel(/^Keep each order’s summary up to date/)).toBeDisabled();
  await expect(manager.page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await manager.context.close();

  const admin = await signIn(browser, 'admin');
  await admin.page.goto('/settings/assistant');
  await admin.page.getByLabel('Automatic requests in 24 hours, at most').fill('many');
  await admin.page.getByRole('button', { name: 'Save' }).click();
  await expect(admin.page.getByText('Enter a whole number.')).toBeVisible();
  await admin.page.getByLabel('Automatic requests in 24 hours, at most').fill('150');
  await admin.page.getByLabel(/^Keep each order’s summary up to date/).uncheck();
  await admin.page.getByLabel('Summaries, briefs and notes are written in').selectOption({ label: 'Chinese only' });
  await admin.page.getByRole('button', { name: 'Save' }).click();
  await expect(admin.page.getByText('Saved.')).toBeVisible();
  await admin.page.reload();
  await expect(admin.page.getByLabel(/^Keep each order’s summary up to date/)).not.toBeChecked();
  await expect(admin.page.getByLabel('Automatic requests in 24 hours, at most')).toHaveValue('150');
  await expect(admin.page.getByLabel('Summaries, briefs and notes are written in')).toHaveValue('zh');
  await expect(admin.page.getByText('of at most 150')).toBeVisible();
  await shot(admin.page, '20-assistant-settings');
  await admin.context.close();
});
