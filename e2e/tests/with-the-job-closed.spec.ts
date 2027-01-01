import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectSaid, expectStage, file, jobLine, openMore, openTab, pdf, runScript, saveJobLine, shot, signIn } from './helpers';

// The balance does not wait for the certificate of compliance. So a job can be paid for, and
// closed, with things still open on it: the certificate has not come from the electrician, the
// rebate has not been applied for, nobody noted the approval. Those stay on operations' workbench
// and on the job's own lines, and are still done on the closed job. A thank-you that had not gone
// out when the money came does not ask for it any more.

/** Goods of this file's own, on a shelf of its own: what other files left in stock does not matter here. */
const STORE = 'Loose ends store';
const PANEL = 'Loose ends 440 W panel';
const ELECTRICIAN = 'Lou Send Electrical';
const lead = { externalId: 'loose-ends-1', firstName: 'Cleo', lastName: 'Closing', phone: '0416 300 401', email: 'cleo.closing@example.com', address: '4 Ledger Lane', suburb: 'Ryde', state: 'NSW', postcode: '2112' };
const todo = (page: Page) => page.locator('#todo');
const row = (list: Locator, name: string) => list.getByRole('listitem').filter({ hasText: name });

test('a job that is paid before its certificate stays on the desk of operations until what is open on it is done', async ({ browser }) => {
  const made = runScript<{ orderId: string; orderNo: string; status: string }>('job-ready.ts', [JSON.stringify(lead), STORE, PANEL]);
  const { context, page } = await signIn(browser, 'ops');
  await page.goto(`/ops/orders/${made.orderId}`);
  // No day was set for it, so the step is among the ones that are rarely taken.
  await (await openMore(page)).getByRole('button', { name: 'Installation done' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Installation done' }).click();
  await expectSaid(page, 'The installation is marked as done.');

  // ---- the customer pays the same hour: finance records it, and the job is closed
  const fin = await signIn(browser, 'fin');
  await fin.page.goto('/finance?tab=final');
  await fin.page.getByRole('row').filter({ hasText: made.orderNo }).getByRole('button', { name: 'Final payment received' }).click();
  await fin.page.getByRole('dialog').getByRole('button', { name: 'Confirm and close the job' }).click();
  await expectSaid(fin.page, 'Final payment confirmed. The job is closed.');
  await fin.context.close();

  // ---- the thank-you had not gone out yet. It asks for a balance that has arrived: it is held back, and nobody sends it by hand
  await page.reload();
  await expectStage(page, 'Completed');
  await openTab(page, 'Email');
  const notices = page.locator('#notices');
  await expect(notices.getByText('The balance arrived before this went out, and this e-mail asks for it.')).toBeVisible();
  await expect(notices.getByRole('button', { name: 'Send again' })).toHaveCount(0);

  // ---- the closed job is still on the workbench, for what is open on it
  await page.goto('/work');
  const onDesk = row(todo(page), 'Cleo Closing');
  await expect(onDesk.getByText('Completed', { exact: true })).toBeVisible();
  await expect(onDesk.getByText('Apply for the connection approval', { exact: true })).toBeVisible();
  await expect(onDesk.getByText(/^Also: .*File the certificate of compliance/)).toBeVisible();
  await shot(page, '98-closed-job-on-the-workbench');
  await onDesk.getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'Cleo Closing' })).toBeVisible();
  const job = page.locator('#job');
  const open = [
    ['ca', 'Apply for the connection approval'],
    ['stc', 'Assign the job for the certificates'],
    ['install', 'Choose the electrician'],
    ['rebate', 'Apply for the rebate'],
    ['certificate', 'File the certificate of compliance'],
  ] as const;
  for (const [line, words] of open) await expect(jobLine(page, line).getByText(words, { exact: true })).toBeVisible();
  await expect(job.getByText('5 to do', { exact: true })).toBeVisible();
  // The balance has its line too, with what came in, and nothing asks for it any more.
  await expect(jobLine(page, 'balance').getByText(/^Received: \$/)).toBeVisible();

  // ---- what nobody recorded is recorded on the closed job; its day and its delivery are history
  await expect(jobLine(page, 'delivery').getByRole('button')).toHaveCount(0);
  await saveJobLine(page, 'ca', 'Update', async (window) => {
    await window.getByLabel('Connection approval').selectOption({ label: 'Approved' });
    await window.locator('#job-ca-ref').fill('CA-4410');
  });
  await expectSaid(page, 'Saved.');
  await saveJobLine(page, 'stc', 'Record the platform', (window) => window.getByLabel('Job assigned on').selectOption({ label: 'Formbay' }));
  // Who did the installation can be chosen from the list, with no day to set any more, or added to the list from here.
  await jobLine(page, 'install').getByRole('button', { name: 'Record the electrician' }).click();
  const who = page.getByRole('dialog');
  await expect(who.getByText('The job is closed: its day stays as it is on record. Who did the installation can still be noted.')).toBeVisible();
  await expect(who.getByLabel('Installer', { exact: true })).toBeVisible();
  await expect(who.getByLabel('Installation date')).toHaveCount(0);
  await who.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add an electrician' }).click();
  await page.getByRole('dialog').locator('#new-installer-name').fill(ELECTRICIAN);
  await page.getByRole('dialog').getByRole('button', { name: 'Add to the list and to this job' }).click();
  await expect(jobLine(page, 'install').getByText(ELECTRICIAN, { exact: true }).filter({ visible: true })).toBeVisible();
  for (const [line, words] of open.slice(0, 3)) await expect(jobLine(page, line).getByText(words, { exact: true })).toHaveCount(0);
  await expect(job.getByText('2 to do', { exact: true })).toBeVisible();
  await shot(page, '99-closed-job-still-to-record');

  // ---- the job has no rebate after all: that is put right on the closed job too
  await openTab(page, 'Customer & sale');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'There is none' }).click();
  await expect(page.getByText('No rebate on this job')).toBeVisible();

  // ---- the certificate comes from the electrician a week later, and is filed on the closed job
  await openTab(page, 'Overview');
  await expect(jobLine(page, 'rebate').getByText('No rebate on this job')).toBeVisible();
  await jobLine(page, 'certificate').getByRole('link', { name: 'File it' }).click();
  await expect(page.locator('#folder-compliance_certificate')).toBeInViewport();
  await page.locator('#folder-compliance_certificate input[type=file]').setInputFiles(file('certificate-of-compliance.pdf', pdf('certificate for Cleo'), 'application/pdf'));
  await expect(page.locator('#folder-compliance_certificate').getByText('certificate-of-compliance.pdf')).toBeVisible();

  // ---- nothing is open any more: the job leaves the desk
  await openTab(page, 'Overview');
  await expect(job.getByText('All settled')).toBeVisible();
  await expect(job.getByText(/^\d+ to do$/)).toHaveCount(0);
  await page.goto('/work');
  await expect(page.getByRole('heading', { name: 'To do now' })).toBeVisible();
  await expect(row(page.locator('main'), 'Cleo Closing')).toHaveCount(0);
  await context.close();
});
