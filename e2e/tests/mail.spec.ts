import { expect, test } from '@playwright/test';
import { E2E } from '../env';
import { expectStage, file, folder, messageText, openTab, pdf, png, readMailboxes, sentByCrm, shot, signIn, state, storyLine, timeline, writeMessage } from './helpers';

// E-mail with a customer, against a stand-in for Zoho: connecting a mailbox, writing from an
// order, the customer's answer arriving with an attachment, filing that attachment, and writing
// again: under the letters before, or as an e-mail of its own. A signed copy that comes by e-mail
// is filed from there, and ends the waiting for an answer.
test.describe.configure({ mode: 'serial' });

const lead = { externalId: 'mail-1', firstName: 'Mia', lastName: 'Mailer', phone: '0413 222 333', email: 'mia.mailer@example.com', address: '5 Letter Ln', suburb: 'Ryde', state: 'NSW', postcode: '2112', components: ['Solar'] };
const SUBJECT = 'Your solar options';
let orderUrl = '';

test('a salesperson connects their own mailbox', async ({ browser }) => {
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [lead] }) });
  expect(res.status).toBe(200);

  const manager = await signIn(browser, 'manager');
  await manager.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Unassigned leads/ }).click();
  await manager.page.getByLabel('Select Mia Mailer').check();
  // The option carries the number of open orders, which depends on what ran before.
  const sam = (await manager.page.getByLabel('Assign selected to').locator('option').allTextContents()).find((text) => text.startsWith('Sam Sales'))!;
  await manager.page.getByLabel('Assign selected to').selectOption({ label: sam });
  await manager.page.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(manager.page.getByText('The pool is empty')).toBeVisible();
  await manager.context.close();

  const { context, page } = await signIn(browser, 'sam');
  await page.getByRole('link', { name: 'Mia Mailer' }).click();
  await page.waitForURL(/\/orders\/ord_/);
  orderUrl = page.url().split('?')[0]!;

  // The job is opened first: until then nothing is recorded on the lead or written from it.
  await page.getByLabel('Lead source').selectOption({ label: 'Bluven website' });
  await page.getByRole('button', { name: 'Open job' }).click();
  await expectStage(page, 'Qualifying');

  // Without a mailbox the Email tab says so and offers the way to connect one.
  await openTab(page, 'Email');
  await expect(page.getByText('Your mailbox is not connected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write an email' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Connect your mailbox' }).first().click();
  await expect(page.getByRole('heading', { name: 'No mailbox connected' })).toBeVisible();
  // Off to "Zoho", which agrees at once, and back.
  await page.getByRole('link', { name: 'Connect Zoho Mail' }).click();
  await page.waitForURL(/\/account\/email\?connected=1/);
  await expect(page.getByText('Connected. E-mail with your customers')).toBeVisible();
  await expect(page.getByRole('heading', { name: E2E.mailbox })).toBeVisible();
  await context.close();
});

test('writes to the customer from the order, with a file of the order attached', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=documents`);
  const photos = folder(page, 'Installation location photos');
  await photos.locator('input[type=file]').last().setInputFiles(file('roof-north.png', png(21), 'image/png'));
  await expect(photos.getByText('roof-north.png').first()).toBeVisible();

  await openTab(page, 'Email');
  await page.getByRole('button', { name: 'Write an email' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(lead.email);
  // Nothing was exchanged with this customer yet, so there is nothing to go on with.
  await expect(dialog.getByLabel('Goes on with')).toHaveCount(0);
  // A typo in the address must not send a customer's file to a stranger.
  await dialog.getByLabel('To', { exact: true }).fill('mia.mailer@exmaple.com');
  await dialog.getByLabel('Subject', { exact: true }).fill(SUBJECT);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Hi Mia,\n\nHere is the roof we talked about. Could you send me a recent electricity bill?\n\nSam');
  // Selecting what was written with the mouse, and letting go beside the window, leaves the window open.
  const written = (await dialog.getByLabel('Message', { exact: true }).boundingBox())!;
  await page.mouse.move(written.x + written.width - 12, written.y + written.height - 12);
  await page.mouse.down();
  await page.mouse.move(6, 6, { steps: 6 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  // A click beside it closes it as before, and what was written is still there when it is opened again.
  await page.mouse.click(6, 6);
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Write an email' }).click();
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(SUBJECT);
  expect(await messageText(dialog.getByLabel('Message', { exact: true }))).toContain('Here is the roof we talked about.');
  await dialog.getByRole('checkbox', { name: /roof-north\.png/ }).check();
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText('At least one recipient must be an address on this customer’s record')).toBeVisible();
  expect(await sentByCrm()).toHaveLength(0);

  await dialog.getByLabel('To', { exact: true }).fill(lead.email);
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(SUBJECT).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('written in the CRM')).toBeVisible();
  // Writing to the customer is following up: the stage stays where it is.
  await expectStage(page, 'Qualifying');

  const sent = await sentByCrm();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: [lead.email], subject: SUBJECT, attachments: ['roof-north.png'], replyTo: null });
  expect(sent[0]!.content).toContain('Could you send me a recent electricity bill?');

  // When the sent folder is read, the message is recognised and not shown twice.
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, stored: 0, failed: 0 });
  await page.reload();
  await expect(page.locator('li').filter({ hasText: SUBJECT })).toHaveCount(1);
  await context.close();
});

test('the customer’s answer arrives with its attachment, which is filed into the order', async ({ browser }) => {
  const received = await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({
      from: lead.email,
      fromName: 'Mia Mailer',
      subject: `Re: ${SUBJECT}`,
      inReplyToSubject: SUBJECT,
      html: '<div>Hi Sam,</div><div>My latest bill is attached.</div><script>document.title="pwned"</script><img src="https://tracker.example/pixel.gif">',
      attachments: [{ name: 'AGL bill Oct.pdf', base64: pdf('AGL bill October').toString('base64') }],
    }),
  });
  expect(received.status).toBe(200);
  // Mail from someone the CRM does not know stays in the mailbox and out of the CRM.
  await fetch(`${E2E.zohoUrl}/__test/receive`, { method: 'POST', body: JSON.stringify({ from: 'newsletter@shop.example', subject: 'Big sale', html: '<p>Buy now</p>' }) });
  // The salesperson has the CRM open, on the list of their orders, when the answer comes in.
  const { context, page } = await signIn(browser, 'sam');
  await page.clock.install();
  await page.goto('/orders');
  const bell = page.getByRole('button', { name: /^Notifications, / });
  const unreadBefore = Number(/(\d+) unread/.exec((await bell.getAttribute('aria-label')) ?? '')?.[1] ?? 0);
  const row = page.getByRole('row').filter({ hasText: 'Mia Mailer' });
  await expect(row).toBeVisible();
  await expect(row.getByText('New from the customer')).toHaveCount(0);
  expect(readMailboxes()).toMatchObject({ mailboxes: 1, stored: 1, failed: 0 });

  // Within half a minute they are told, whatever page they are on: a notice pops up and stays, the
  // bell and the browser's tab count one more, and the list marks the order the customer wrote on.
  await page.clock.fastForward(31_000);
  const notices = page.getByRole('region', { name: 'New notifications' });
  await expect(notices.getByText(/email from Mia Mailer/)).toBeVisible();
  await expect(notices.getByText('From a customer')).toBeVisible();
  await expect(bell).toHaveAccessibleName(`Notifications, ${unreadBefore + 1} unread`);
  await expect(page).toHaveTitle(`(${unreadBefore + 1}) Orders · Bluven CRM`);
  await expect(row.getByText('New from the customer')).toBeVisible();
  await shot(page, '16-customer-wrote');
  // A notice about a customer does not go away by itself.
  await page.clock.fastForward(60_000);
  await expect(notices.getByText(/email from Mia Mailer/)).toBeVisible();

  // The bell lists what is unread, the newest first.
  await bell.click();
  const unread = page.getByRole('region', { name: 'Unread notifications' });
  await expect(unread.getByRole('listitem').first()).toContainText(/email from Mia Mailer/);
  await expect(unread.getByRole('link', { name: /^See all notifications/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(unread).toHaveCount(0);

  // Opening the order shows what came in, and is having seen it: the notice goes, and the bell counts one less.
  await row.getByRole('link', { name: 'Mia Mailer' }).click();
  await page.waitForURL(orderUrl);
  const news = page.getByRole('status').filter({ hasText: 'New from the customer' });
  await expect(news).toContainText(/email from Mia Mailer/);
  await expect(news).toContainText(`Re: ${SUBJECT}`);
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /^Email/ })).toContainText('Unread e-mail from the customer');
  await expect(bell).toHaveAccessibleName(unreadBefore > 0 ? `Notifications, ${unreadBefore} unread` : 'Notifications, none unread');
  await expect(notices).toHaveCount(0);
  await expect(page).toHaveTitle(unreadBefore > 0 ? `(${unreadBefore}) Order · Bluven CRM` : 'Order · Bluven CRM');
  await shot(page, '16-customer-wrote-order');
  await news.getByRole('link', { name: 'Read the e-mail' }).click();
  await page.waitForURL(`${orderUrl}?tab=email`);
  await expect(page.getByRole('status').filter({ hasText: 'New from the customer' })).toHaveCount(0);
  // The list no longer marks it, and it is kept among the notifications as read.
  await page.goto('/orders');
  await expect(row).toBeVisible();
  await expect(row.getByText('New from the customer')).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Notifications/ }).click();
  await expect(page.getByRole('main').getByText(/email from Mia Mailer/)).toBeVisible();

  await page.goto(`${orderUrl}?tab=email`);
  const message = page.locator('li').filter({ hasText: `Re: ${SUBJECT}` }).first();
  await expect(message.getByText('Received')).toBeVisible();
  await expect(message.getByText('My latest bill is attached.')).toBeVisible();
  await expect(page.getByText('Big sale')).toHaveCount(0);

  // The attachment opens for the salesperson; the original formatting is shown as a document that can do nothing.
  const link = message.getByRole('link', { name: 'AGL bill Oct.pdf' });
  const attachment = await context.request.get((await link.getAttribute('href'))!);
  expect(attachment.status()).toBe(200);
  expect(attachment.headers()['content-type']).toBe('application/pdf');
  const original = await context.request.get((await message.getByRole('link', { name: 'View with original formatting' }).getAttribute('href'))!);
  expect(original.headers()['content-security-policy']).toContain('sandbox');
  expect(original.headers()['content-security-policy']).toContain("default-src 'none'");

  // File it where it belongs.
  await message.getByLabel('Folder for AGL bill Oct.pdf').selectOption({ label: 'Electricity bill' });
  await message.getByRole('button', { name: 'File', exact: true }).click();
  await expect(message.getByText('Filed as Electricity bill')).toBeVisible();
  await shot(page, '16-email');
  await openTab(page, 'Documents');
  await expect(folder(page, 'Electricity bill').getByText('AGL bill Oct.pdf').first()).toBeVisible();

  // The timeline carries both messages.
  await openTab(page, 'Overview');
  await expect(storyLine(page, `Email from Mia Mailer: Re: ${SUBJECT}`)).toBeVisible();
  await expect(storyLine(page, `Email to Mia Mailer: ${SUBJECT}`)).toBeVisible();
  await context.close();
});

test('the owner of a mailbox can ask where a customer’s mail went, and a browser fills one address field at a time', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto('/account/email');
  const card = page.locator('form').filter({ hasText: 'The customer’s e-mail address' });
  await card.getByLabel('The customer’s e-mail address').fill(lead.email);
  await card.getByRole('button', { name: 'Look for it' }).click();
  const answer = card.getByRole('listitem').filter({ hasText: `Re: ${SUBJECT}` });
  await expect(answer.getByText('It is on the order.')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Mia Mailer' })).toBeVisible();
  await shot(page, '16b-missing-mail');
  // Someone the CRM does not know, and then what the answer leads to.
  await card.getByLabel('The customer’s e-mail address').fill('newsletter@shop.example');
  await card.getByRole('button', { name: 'Look for it' }).click();
  await expect(card.getByText('It is on no customer’s record.')).toBeVisible();
  await expect(card.getByText('Left out: the address is on no customer’s record')).toBeVisible();

  // Fields in one autofill section are filled together, so every one has its own.
  await page.goto(orderUrl);
  await page.getByRole('heading', { name: 'Customer', exact: true }).locator('xpath=ancestor::div[.//button][1]').getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit customer' });
  await expect(dialog).toBeVisible();
  for (const name of ['email', 'phone']) {
    const sections = await dialog.locator(`input[name="${name}"]`).evaluateAll((fields) => fields.map((f) => f.getAttribute('autocomplete')));
    expect(sections.length).toBeGreaterThanOrEqual(4);
    expect(new Set(sections).size).toBe(sections.length);
  }
  await context.close();
});

test('a reply goes out in the same conversation', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=email`);
  const message = page.locator('li').filter({ hasText: `Re: ${SUBJECT}` }).first();
  await message.getByRole('button', { name: 'Reply' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(lead.email);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Thanks Mia, that is all I need.');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();

  const sent = await sentByCrm();
  expect(sent).toHaveLength(2);
  // Sent as an answer to the customer's message, so both mail programs keep the thread together.
  expect(sent[1]!.replyTo).not.toBeNull();
  expect(sent[1]).toMatchObject({ to: [lead.email], subject: `Re: ${SUBJECT}` });
  await context.close();
});

test('a letter started on the order goes on with the exchange before, unless it is to be a new one', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=email`);
  await page.getByRole('button', { name: 'Write an email' }).click();
  const dialog = page.getByRole('dialog');
  const goesOn = dialog.getByLabel('Goes on with');
  // The exchange of the customer is chosen already, with its subject and the address they wrote from.
  await expect(goesOn.locator('option')).toHaveText([new RegExp(`^Re: ${SUBJECT} · \\d+ \\w+ \\d{4}$`), 'Nothing: start a new e-mail']);
  await expect(goesOn).not.toHaveValue('');
  await expect(dialog.getByText('The customer finds it under the e-mails you have exchanged before.')).toBeVisible();
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue(lead.email);
  // A new one begins with no subject, and going back to the exchange brings its subject back.
  await goesOn.selectOption({ label: 'Nothing: start a new e-mail' });
  await expect(dialog.getByText('The customer gets it as an e-mail of its own.')).toBeVisible();
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue('');
  await goesOn.selectOption({ index: 0 });
  await expect(dialog.getByLabel('Subject', { exact: true })).toHaveValue(`Re: ${SUBJECT}`);
  await writeMessage(dialog.getByLabel('Message', { exact: true }), 'Hi Mia,\n\nOne more thing: a photo of your meter box would help.\n\nSam');
  await shot(page, '111-letter-goes-on');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toBeHidden();
  const sent = await sentByCrm();
  expect(sent).toHaveLength(3);
  // It answers the customer's last message, as the letter sent with "Reply" did: their mail program shows one conversation.
  expect(sent[2]).toMatchObject({ to: [lead.email], subject: `Re: ${SUBJECT}`, replyTo: sent[1]!.replyTo });
  await context.close();
});

test('a photo the customer pastes into an answer is seen on the order, opened and filed', async ({ browser }) => {
  // An invented bill, photographed.
  const drawing = await browser.newPage({ viewport: { width: 560, height: 760 }, deviceScaleFactor: 2 });
  await drawing.setContent(`<body style="margin:0;font:16px Arial,sans-serif;color:#23302f"><div style="box-sizing:border-box;width:560px;height:760px;padding:40px;background:linear-gradient(160deg,#fff,#f0ece4 70%,#dcd6ca)">
    <div style="display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #1f7a74;padding-bottom:12px"><b style="font-size:28px;color:#1f7a74">Example Energy</b><span>Electricity account</span></div>
    <p>Mia Mailer<br>5 Letter Ln, Ryde NSW 2112</p><p style="font-size:30px;margin:28px 0 4px">Amount due <b>$412.60</b></p><p>1 August to 31 October 2026 · 92 days · 1,656 kWh</p>
    <div style="display:flex;align-items:flex-end;gap:14px;height:260px;margin-top:32px;border-bottom:1px solid #8a9695">${[150, 172, 210, 238, 226, 184, 158, 166, 196].map((h) => `<div style="flex:1;height:${h}px;background:linear-gradient(#2c9c93,#1f7a74)"></div>`).join('')}</div><p>Average daily use: 18 kWh</p></div></body>`);
  const bill = await drawing.screenshot({ type: 'jpeg', quality: 90 });
  await drawing.context().close();
  // The answer is nothing but the photo, which stands in the text above the letter it answers.
  const received = await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({
      from: lead.email,
      fromName: 'Mia Mailer',
      subject: `Re: ${SUBJECT}`,
      inReplyToSubject: SUBJECT,
      html: `<div dir="ltr"><img src="cid:ii_bill" alt="IMG_2041.jpg" width="414"></div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">Sam Sales &lt;${E2E.mailbox}&gt; 于2027年1月1日周五 20:10写道：<br></div><blockquote class="gmail_quote" style="border-left:1px solid #ccc;padding-left:1ex"><p>Hi Mia,</p><p>Here is the roof we talked about. Could you send me a recent electricity bill?</p></blockquote></div>`,
      attachments: [{ name: 'IMG_2041.jpg', base64: bill.toString('base64'), cid: 'ii_bill' }],
    }),
  });
  expect(received.status).toBe(200);
  expect(readMailboxes()).toMatchObject({ stored: 1, failed: 0 });

  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=email`);
  const message = page.locator('li').filter({ hasText: 'IMG_2041.jpg' }).first();
  await expect(message.getByText('[image: IMG_2041.jpg]', { exact: true })).toBeVisible();
  const preview = message.getByRole('img', { name: 'IMG_2041.jpg' });
  await preview.scrollIntoViewIfNeeded();
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(640);
  // What they quote underneath is a click away.
  const quoted = message.getByText('Could you send me a recent electricity bill?');
  await expect(quoted).toBeHidden();
  await message.getByText('… show the whole message').click();
  await expect(quoted).toBeVisible();
  await message.getByText('Show less of the message').click();
  await expect(quoted).toBeHidden();

  // The picture opens as it was sent, and stands in its place when the letter is shown with its formatting.
  const opened = await context.request.get((await message.getByRole('link', { name: 'IMG_2041.jpg' }).first().getAttribute('href'))!);
  expect([opened.status(), opened.headers()['content-type'], (await opened.body()).equals(bill)]).toEqual([200, 'image/jpeg', true]);
  const original = await context.newPage();
  await original.goto((await message.getByRole('link', { name: 'View with original formatting' }).getAttribute('href'))!);
  await expect.poll(() => original.locator('img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.width])).toEqual([1120, 414]);
  await original.close();

  // In Chinese the letter stays as it is, and only what stands for the picture is said in Chinese.
  const language = (value: string) => context.addCookies([{ name: 'language', value, url: E2E.baseURL }]);
  await language('zh');
  await page.goto(`${orderUrl}?tab=email`);
  await expect(message.getByText('[图片：IMG_2041.jpg]', { exact: true })).toBeVisible();
  await message.getByLabel('IMG_2041.jpg 放进哪一类').selectOption({ label: '电费账单' });
  await expect(message.getByRole('button', { name: '存入', exact: true })).toBeEnabled();
  await shot(page, '102-photo-in-a-letter-chinese');
  await language('en');
  await page.goto(`${orderUrl}?tab=email`);

  // It is filed like any other file, and the story of the order says that a picture came.
  await message.getByLabel('Folder for IMG_2041.jpg').selectOption({ label: 'Electricity bill' });
  await message.getByRole('button', { name: 'File', exact: true }).click();
  await expect(message.getByText('Filed as Electricity bill')).toBeVisible();
  await shot(page, '102-photo-in-a-letter');
  await openTab(page, 'Documents');
  await expect(folder(page, 'Electricity bill').getByText('IMG_2041.jpg').first()).toBeVisible();
  await openTab(page, 'Overview');
  const line = storyLine(page, '[image: IMG_2041.jpg]');
  await expect(line).toBeVisible();
  // The line shows how the letter begins; the whole of it is one press away.
  const whole = timeline(page).getByText('[image: IMG_2041.jpg]', { exact: true });
  await expect(whole).toBeHidden();
  await line.click();
  await expect(whole).toBeVisible();
  // Nobody who does not work on the order sees the picture, large or small.
  await openTab(page, 'Email');
  const href = (await message.getByRole('link', { name: 'IMG_2041.jpg' }).first().getAttribute('href'))!;
  await context.close();
  const stranger = await signIn(browser, 'alex');
  for (const address of [href, `${href}/preview`]) expect((await stranger.context.request.get(address)).status()).toBe(404);
  await stranger.context.close();
});

test('the correspondence is for the people on the order, and a manager sees who is connected', async ({ browser }) => {
  const alex = await signIn(browser, 'alex');
  expect((await alex.page.goto(`${orderUrl}?tab=email`))!.status()).toBe(404);
  await alex.context.close();

  const sam = await signIn(browser, 'sam');
  await sam.page.goto(`${orderUrl}?tab=email`);
  const href = (await sam.page.getByRole('link', { name: 'AGL bill Oct.pdf' }).first().getAttribute('href'))!;
  await sam.context.close();
  const stranger = await signIn(browser, 'alex');
  expect((await stranger.context.request.get(href)).status()).toBe(404);
  expect((await stranger.page.goto('/settings/email'))!.status()).toBe(404);
  await stranger.context.close();

  const manager = await signIn(browser, 'manager');
  await manager.page.goto('/settings/email');
  const row = manager.page.locator('tr').filter({ hasText: E2E.mailbox });
  await expect(row.getByText('Sam Sales')).toBeVisible();
  await expect(row.getByText('Working')).toBeVisible();
  await manager.context.close();
});

test('the owner decides how much of a mailbox is kept, and an address from the website form waits for a person', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto('/account/email');
  await expect(page.getByText('Now: Customers I work with.')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Keep e-mail with every customer' }).click();
  await expect(page.getByText('Now: Every customer in the CRM.')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Keep only e-mail with the customers I work with' }).click();
  await expect(page.getByText('Now: Customers I work with.')).toBeVisible();

  // Someone fills in the website form with Mia's phone number and an address of their own.
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` },
    body: JSON.stringify({ leads: [{ ...lead, externalId: 'mail-2', email: 'not.mia@example.net' }] }),
  });
  expect((await res.json()).results[0]).toMatchObject({ status: 'duplicate' });

  // The address is on the record, marked, and the order's mail cannot go to it.
  await page.goto(orderUrl);
  const marked = page.getByText('came with a website enquiry, not confirmed');
  await expect(marked).toBeVisible();
  await openTab(page, 'Email');
  await page.getByRole('button', { name: 'Write an email' }).click();
  const compose = page.getByRole('dialog');
  await compose.getByLabel('Goes on with').selectOption({ label: 'Nothing: start a new e-mail' });
  await compose.getByLabel('To', { exact: true }).fill('not.mia@example.net');
  await compose.getByLabel('Subject', { exact: true }).fill('Your contract');
  await writeMessage(compose.getByLabel('Message', { exact: true }), 'Attached.');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose.getByText(/nobody has confirmed that it is the customer’s/)).toBeVisible();
  expect((await sentByCrm()).some((m) => m.to.includes('not.mia@example.net'))).toBe(false);
  await page.keyboard.press('Escape');

  // A person who knows it is hers confirms it.
  await openTab(page, 'Overview');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(marked).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'not.mia@example.net' })).toBeVisible();
  await context.close();
});

test('a quote version gets its file, goes out by e-mail, and is recorded as sent by that', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(orderUrl);
  await openTab(page, 'Proposal & deposit');
  // As a version arrives from Pylon: the figures, and no file.
  await page.getByRole('button', { name: 'Add quote version' }).click();
  const add = page.getByRole('dialog');
  await add.getByLabel('Short description').fill('8 kW solar');
  await add.getByLabel('Solar size (kW)').fill('8');
  await add.getByLabel('Total price').fill('8,400');
  await add.getByLabel('Deposit ($)').fill('840');
  await add.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByText('Not sent', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Attach file' }).click();
  const attach = page.getByRole('dialog');
  await attach.getByLabel('Quote file (PDF)').setInputFiles(file('Quote - Mia Mailer.pdf', pdf('quote for Mia'), 'application/pdf'));
  await attach.getByRole('button', { name: 'Attach file' }).click();
  await expect(page.getByRole('link', { name: 'Quote - Mia Mailer.pdf' })).toBeVisible();
  // Having a file is not having been sent.
  await expect(page.getByText('Not sent', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replace file' })).toBeVisible();

  // Sent from the Email tab with the file attached: that is what records the version as sent.
  await openTab(page, 'Email');
  await page.getByRole('button', { name: 'Write an email' }).click();
  const compose = page.getByRole('dialog');
  await compose.getByLabel('Goes on with').selectOption({ label: 'Nothing: start a new e-mail' });
  await compose.getByLabel('Subject', { exact: true }).fill('Your quote');
  await writeMessage(compose.getByLabel('Message', { exact: true }), 'Hi Mia,\n\nYour quote is attached.\n\nSam');
  await compose.getByRole('checkbox', { name: /Quote - Mia Mailer\.pdf/ }).check();
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden();
  expect((await sentByCrm()).at(-1)).toMatchObject({ subject: 'Your quote', attachments: ['Quote - Mia Mailer.pdf'], replyTo: null });
  await openTab(page, 'Proposal & deposit');
  await expect(page.getByText('Not sent', { exact: true })).toHaveCount(0);
  await expectStage(page, 'Proposal sent');
  await context.close();
});

test('a message is written with formatting, and a file from the computer goes with it and stays on the order', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'sam');
  await page.goto(`${orderUrl}?tab=email`);
  const before = (await sentByCrm()).length;
  await page.getByRole('button', { name: 'Write an email' }).click();
  const compose = page.getByRole('dialog');
  // Both exchanges are there to go on with, the latest first. This one is a letter of its own again.
  await expect(compose.getByLabel('Goes on with').locator('option')).toHaveText([/^Re: Your quote · /, new RegExp(`^Re: ${SUBJECT} · `), 'Nothing: start a new e-mail']);
  await compose.getByLabel('Goes on with').selectOption({ label: 'Nothing: start a new e-mail' });
  await compose.getByLabel('Subject', { exact: true }).fill('What we still need');
  const body = compose.getByLabel('Message', { exact: true });
  await writeMessage(body, 'Hi Mia,\n\nPlease reply by Friday.\n\nThe roof photo\n\nThe meter box\n\nThe details are on our website');

  // Formatting is applied to what is selected, as in any mail program.
  await body.getByText('Hi Mia,').click({ clickCount: 3 });
  await compose.getByRole('button', { name: /^Italic/ }).click();
  await compose.getByRole('button', { name: /^Underline/ }).click();
  await body.getByText('Please reply by Friday.').click({ clickCount: 3 });
  await compose.getByRole('button', { name: /^Bold/ }).click();
  await compose.getByRole('button', { name: 'Text colour' }).click();
  await compose.getByRole('button', { name: 'Red', exact: true }).click();
  await compose.getByLabel('Font', { exact: true }).selectOption({ label: 'Georgia' });
  await compose.getByLabel('Size', { exact: true }).selectOption('18');
  await body.getByText('The roof photo').click();
  await body.press('Home');
  await body.press('Shift+ArrowDown');
  await body.press('Shift+End');
  await compose.getByRole('button', { name: 'Numbered list' }).click();
  await body.getByText('The details are on our website').click();
  await body.press('End');
  await body.press('Shift+ControlOrMeta+ArrowLeft');
  await compose.getByRole('button', { name: 'Link' }).click();
  await compose.getByLabel('Link to').fill('bluven.com.au');
  await compose.getByRole('button', { name: 'Apply' }).click();
  await expect(body.getByRole('link', { name: 'website' })).toHaveAttribute('href', 'https://bluven.com.au');

  // A file from the computer is put into the order's documents, and ticked to go with the message.
  await expect(compose.getByLabel(/Saved in the order’s documents as/)).toHaveValue(await compose.getByLabel(/Saved in the order’s documents as/).locator('option', { hasText: 'Other documents' }).getAttribute('value') ?? '');
  await compose.getByLabel('Files from computer').setInputFiles(file('Site plan - Mia Mailer.pdf', pdf('site plan for Mia'), 'application/pdf'));
  await expect(compose.getByRole('checkbox', { name: /Site plan - Mia Mailer\.pdf/ })).toBeChecked();
  await shot(page, '26-email-formatting');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden();

  const sent = await sentByCrm();
  expect(sent).toHaveLength(before + 1);
  const out = sent.at(-1)!;
  expect(out).toMatchObject({ to: [lead.email], subject: 'What we still need', attachments: ['Site plan - Mia Mailer.pdf'] });
  expect(out.content).toContain('<em><u>Hi Mia,</u></em>');
  expect(out.content).toContain('<span style="color:#dc2626;font-family:Georgia, serif;font-size:18px"><strong>Please reply by Friday.</strong></span>');
  expect(out.content).toContain('<ol style="margin:0 0 12px;padding-left:24px"><li style="margin:0 0 4px"><p style="margin:0">The roof photo</p></li><li style="margin:0 0 4px"><p style="margin:0">The meter box</p></li></ol>');
  expect(out.content).toContain('The details are on our <a href="https://bluven.com.au">website</a>');
  // Only the formatting itself reaches the customer: nothing the editor uses for itself.
  expect(out.content).not.toMatch(/class=|data-|contenteditable|target=/);

  // The CRM keeps the readable text, and the file is in the order's documents.
  await expect(page.locator('li').filter({ hasText: 'What we still need' }).first().getByText(/1\. The roof photo/)).toBeVisible();
  await openTab(page, 'Documents');
  await expect(folder(page, 'Other documents').getByRole('link', { name: 'Site plan - Mia Mailer.pdf' })).toBeVisible();

  // The next message starts empty, with nothing attached.
  await openTab(page, 'Email');
  await page.getByRole('button', { name: 'Write an email' }).click();
  await expect(compose.getByLabel('Message', { exact: true })).toHaveText('');
  await expect(compose.getByRole('checkbox', { name: /Site plan - Mia Mailer\.pdf/ })).not.toBeChecked();
  // And it goes on with what was sent a moment ago, not with a new e-mail because the last one was.
  await expect(compose.getByLabel('Subject', { exact: true })).toHaveValue('Re: What we still need');
  await context.close();
});

test('the signed copy the customer sends back ends the waiting: from then on only the deposit is to come', async ({ browser }) => {
  const received = await fetch(`${E2E.zohoUrl}/__test/receive`, {
    method: 'POST',
    body: JSON.stringify({ from: lead.email, fromName: 'Mia Mailer', subject: 'Re: Your quote', inReplyToSubject: 'Your quote', html: '<div>Hi Sam,</div><div>Signed and attached.</div>', attachments: [{ name: 'Quote signed.pdf', base64: pdf('quote signed by Mia').toString('base64') }] }),
  });
  expect(received.status).toBe(200);
  expect(readMailboxes()).toMatchObject({ stored: 1, failed: 0 });

  const { context, page } = await signIn(browser, 'sam');
  await page.goto(orderUrl);
  // The letter waits to be read, with the ways a follow-up can go beside it.
  await expectStage(page, 'Proposal sent');
  const next = page.locator('#next');
  await expect(next.getByRole('group', { name: 'How it went' })).toBeVisible();
  await next.getByRole('link', { name: 'Read and answer' }).click();

  const message = page.locator('li').filter({ hasText: 'Signed and attached.' }).first();
  await message.getByRole('button', { name: 'Signed copy…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Archive contract' }).click();
  await expect(dialog).toBeHidden();

  // A signed copy is a yes. Nothing is left to answer: the order says so itself, and has one step, the deposit.
  await expectStage(page, 'Accepted, deposit due');
  await openTab(page, 'Overview');
  await expect(next.getByText(/^The customer said yes on \d+ \w+ \d{4}\.$/)).toBeVisible();
  await expect(next.getByText(/nobody has answered yet/)).toHaveCount(0);
  await expect(next.getByRole('group', { name: 'How it went' })).toHaveCount(0);
  await expect(next.getByRole('link', { name: 'Record the deposit' })).toHaveAttribute('href', /\?tab=deal#deposit$/);
  await shot(page, '112-signed-copy-deposit-due');
  await page.goto('/orders');
  const row = page.getByRole('row').filter({ hasText: 'Mia Mailer' });
  await expect(row.getByText('Accepted, deposit due', { exact: true })).toBeVisible();
  await page.goto('/work');
  await expect(page.locator('#todo').getByRole('listitem').filter({ hasText: 'Mia Mailer' })).toHaveCount(0);
  await context.close();
});
