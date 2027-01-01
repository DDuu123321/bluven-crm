import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E } from '../env';
import { expectStage, openMore, runScript, shot, signIn, state } from './helpers';

// The workbench: the page everybody starts from. First what is theirs to do now, each row
// leading to the place where it is done; under it what waits for somebody else or for a day;
// above them how many orders stand at each step of the line. A salesperson reads their own orders there,
// operations every job, finance the money of the jobs, after-sales what customers asked, the
// managers the whole business. The rules behind the rows are in the unit tests (work.test.ts,
// workbench.test.ts); here the page is used as a person would use it.
test.describe.configure({ mode: 'serial' });

const person = (n: number, firstName: string, lastName: string) => ({ externalId: `bench-${n}`, firstName, lastName, phone: `0417 ${100 + n} ${200 + n}`, email: `${firstName}.${lastName}@example.com`.toLowerCase(), address: `${n} Bench Rd`, suburb: 'Ryde', state: 'NSW', postcode: '2112', components: ['Solar'], notes: '' });
const wanda = person(1, 'Wanda', 'Waiting');
const olga = person(2, 'Olga', 'Opsdesk');
let olgaId = '';
// What a red status says to whoever points at it, and what the managers read, once operations has taken too long.
const LATE_TO_ACCEPT = 'Operations has not accepted the order in time';

const todo = (page: Page) => page.locator('#todo');
const waiting = (page: Page) => page.locator('#waiting');
const row = (list: Locator, name: string) => list.getByRole('listitem').filter({ hasText: name });
const useChinese = (page: Page) => page.context().addCookies([{ name: 'language', value: 'zh', url: E2E.baseURL }]);
// The board: a column for each milestone, and in it a card for each order.
const board = (page: Page, name = 'Orders by milestone') => page.getByRole('list', { name });
const column = (on: Locator, name: string) => on.getByRole('listitem', { name, exact: true });
const card = (in_: Locator, name: string) => in_.getByRole('listitem').filter({ hasText: name });
const columnNames = (on: Locator) => on.locator('> section h2').allInnerTexts();

/** A new enquiry arrives from the website and a manager gives it to Alex. */
async function leadForAlex(browser: Parameters<typeof signIn>[0], l: typeof wanda): Promise<void> {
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

test('a salesperson starts on the workbench: a lead to open, and an order that waits once its next step is planned', async ({ browser }) => {
  await leadForAlex(browser, wanda);
  const { context, page } = await signIn(browser, 'alex');
  // Whoever signs in is sent here.
  await page.goto('/');
  await expect(page).toHaveURL(/\/work$/);
  await expect(page.getByRole('heading', { name: 'Workbench', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Workbench' })).toHaveAttribute('aria-current', 'page');
  // A salesperson has one kind of work: nothing to change between.
  await expect(page.getByRole('navigation', { name: 'Sections' })).toHaveCount(0);

  // A lead that was given to them is theirs to open. The row leads to the order.
  const lead = row(todo(page), 'Wanda Waiting');
  await expect(lead.getByText('Open the job')).toBeVisible();
  await expect(lead.getByText('A new lead: nobody has worked on it yet.')).toBeVisible();
  await expect(lead.getByText('New', { exact: true })).toBeVisible();
  await lead.getByRole('link').click();
  await page.waitForURL(/\/orders\/ord_\w+$/);
  await page.getByLabel('Lead source').selectOption({ label: 'Partner' });
  await page.getByRole('button', { name: 'Open job' }).click();
  await expectStage(page, 'Qualifying');

  // Opened, the customer is to be contacted at once: it stays in the first list, and says so.
  await page.goto('/work');
  await expect(row(todo(page), 'Wanda Waiting').getByText('Contact the customer', { exact: true })).toBeVisible();
  await expect(row(todo(page), 'Wanda Waiting').getByText('Not contacted yet', { exact: true })).toBeVisible();
  await shot(page, '84-workbench-sales');

  // Having spoken to them lets the order wait until the next contact, whose day sets itself.
  await row(todo(page), 'Wanda Waiting').getByRole('link').click();
  await page.getByRole('group', { name: 'How it went' }).getByRole('button', { name: /^Spoke, will talk again/ }).click();
  await page.getByRole('dialog').getByLabel('What they said').fill('Asks her brother about the roof first.');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.goto('/work');
  await expect(row(todo(page), 'Wanda Waiting')).toHaveCount(0);
  const planned = row(waiting(page), 'Wanda Waiting');
  await expect(planned.getByText(/Planned: Contact the customer again, \d/)).toBeVisible();
  await expect(planned.getByText('Next move: The customer')).toBeVisible();

  // A reminder of their own runs beside it. What comes first is what is said.
  await planned.getByRole('link').click();
  await page.getByRole('button', { name: 'Add reminder' }).click();
  await page.getByRole('dialog').getByLabel('What to remind you of').fill('Call back about the roof');
  await page.getByRole('dialog').getByRole('button', { name: 'Add reminder' }).click();
  await expect(page.getByText('Call back about the roof', { exact: true })).toBeVisible();
  await page.goto('/work');
  await expect(planned.getByText(/Planned: Call back about the roof, /)).toBeVisible();

  // The numbers above the lists count the orders at each step of the line, every step in its
  // place whether an order stands at it or not. Under them stand the statuses of the orders. A
  // number narrows both lists, and the statuses, to its step.
  const steps = page.getByRole('navigation', { name: 'Orders by step' });
  for (const [i, name] of ['Everything', 'Proposal', 'Deposit', 'Handover', 'Goods', 'Installation', 'Balance'].entries()) await expect(steps.getByRole('link').nth(i)).toHaveAccessibleName(new RegExp(`^${name}: \\d`));
  const strip = page.getByRole('navigation', { name: 'Orders by status' });
  await expect(strip.getByRole('link', { name: /^Qualifying/ })).toBeVisible();
  await steps.getByRole('link', { name: /^Proposal: / }).click();
  await expect(page).toHaveURL(/\/work\?at=PROPOSAL$/);
  await expect(steps.getByRole('link', { name: /^Proposal: / })).toHaveAttribute('aria-current', 'true');
  await expect(row(waiting(page), 'Wanda Waiting')).toBeVisible();
  // One of its statuses narrows the lists further.
  await strip.getByRole('link', { name: /^Qualifying/ }).click();
  await expect(page).toHaveURL(/\/work\?at=PROPOSAL&status=FOLLOW_UP$/);
  await expect(strip.getByRole('link', { name: /^Qualifying/ })).toHaveAttribute('aria-current', 'true');
  await expect(steps.getByRole('link', { name: /^Proposal: / })).toHaveAttribute('aria-current', 'true');
  await expect(row(waiting(page), 'Wanda Waiting')).toBeVisible();
  const rows = page.locator('#todo li, #waiting li');
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await rows.count()).toBe(await rows.filter({ hasText: 'Qualifying' }).count());
  await strip.getByRole('link', { name: /^Every status/ }).click();
  await expect(page).toHaveURL(/\/work\?at=PROPOSAL$/);
  await steps.getByRole('link', { name: /^Everything: / }).click();
  await expect(page).toHaveURL(/\/work$/);
  // A status narrows by itself too, without a step.
  await strip.getByRole('link', { name: /^Qualifying/ }).click();
  await expect(page).toHaveURL(/\/work\?status=FOLLOW_UP$/);
  await expect(row(waiting(page), 'Wanda Waiting')).toBeVisible();
  await context.close();
});

test('operations start on the workbench: an order to accept, then what its job asks for first', async ({ browser }) => {
  await leadForAlex(browser, olga);
  const alex = await signIn(browser, 'alex');
  await alex.page.goto('/work');
  olgaId = (await row(todo(alex.page), 'Olga Opsdesk').getByRole('link').getAttribute('href'))!.split('?')[0]!.split('/').pop()!;
  expect(runScript('push-order.ts', [olgaId, 'alex'])).toMatchObject({ version: 1 });
  // Pushed: for the salesperson it waits for operations now, and it says by when operations is to answer.
  await alex.page.reload();
  await expect(row(waiting(alex.page), 'Olga Opsdesk').getByText(/^To be accepted by \d+ \w+ \d{4}$/)).toBeVisible();
  await expect(row(waiting(alex.page), 'Olga Opsdesk').getByText('Next move: Operations')).toBeVisible();
  await expect(row(waiting(alex.page), 'Olga Opsdesk').getByTitle(LATE_TO_ACCEPT)).toHaveCount(0);

  const { context, page } = await signIn(browser, 'ops');
  await page.goto('/');
  await expect(page).toHaveURL(/\/work$/);
  const pushed = row(todo(page), 'Olga Opsdesk');
  await expect(pushed.getByText('Accept or refuse the order')).toBeVisible();
  await expect(pushed.getByText('Check the handover and that the deposit has arrived.')).toBeVisible();
  await expect(pushed.getByText('Sales: Alex Sales')).toBeVisible();
  await expect(pushed.getByText('Do this first')).toHaveCount(0);

  // No wait is without an end. Operations has a few working days by the rules: ten days on, the order is late for
  // everybody who looks at it. It is the first thing on operations' list, and the managers have it to look at.
  expect(runScript('age-push.ts', [olgaId, '10'])).toMatchObject({ ok: true });
  await alex.page.reload();
  await expect(row(waiting(alex.page), 'Olga Opsdesk').getByTitle(LATE_TO_ACCEPT)).toBeVisible();
  await alex.context.close();
  await page.reload();
  await expect(pushed.getByText('Do this first')).toBeVisible();
  await page.goto('/ops');
  await expect(page.getByRole('row').filter({ hasText: 'Olga Opsdesk' }).getByText(/^To be accepted by \d+ \w+ \d{4}$/)).toHaveClass(/text-red-700/);
  const manager = await signIn(browser, 'manager');
  await manager.page.goto('/work');
  await expect(row(todo(manager.page), 'Olga Opsdesk').getByText(LATE_TO_ACCEPT)).toBeVisible();
  await expect(row(todo(manager.page), 'Olga Opsdesk').getByText(/^To be accepted by \d+ \w+ \d{4}$/)).toBeVisible();
  await manager.context.close();
  await page.goto('/work');
  await pushed.getByRole('link').click();
  await page.waitForURL(new RegExp(`/ops/orders/${olgaId}$`));
  await page.getByRole('button', { name: 'Accept order' }).click();
  const accept = page.getByRole('dialog');
  await accept.getByLabel(/The deposit of .+ has arrived in the account/).check();
  await accept.getByRole('button', { name: 'Accept order' }).click();
  await expectStage(page, 'Not ordered yet');

  // The job's own page says on its lines what there is to do. The workbench says the same, the first thing first.
  const asked = (await page.locator('#job [data-todo="NOW"]').allInnerTexts()).map((text) => text.trim());
  expect(asked.length).toBeGreaterThan(1);
  await page.goto('/work');
  const job = row(todo(page), 'Olga Opsdesk');
  await expect(job.getByText(asked[0]!, { exact: true })).toBeVisible();
  await expect(job.getByText(`Also: ${asked.slice(1).join(', ')}`)).toBeVisible();
  await shot(page, '85-workbench-operations');
  // And leads to the place on the job where that first thing is done.
  const place = (await job.getByRole('link').getAttribute('href'))!;
  expect(place.startsWith(`/ops/orders/${olgaId}`)).toBe(true);
  await job.getByRole('link').click();
  await page.waitForURL((url) => `${url.pathname}${url.search}${url.hash}` === place);
  await expect(page.getByRole('heading', { name: 'Olga Opsdesk' })).toBeVisible();
  await context.close();
});

test('a manager starts on the overview of the whole business, in English or in Chinese', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await page.goto('/');
  await expect(page).toHaveURL(/\/work$/);
  // Whose move the open orders wait for, and the leads nobody has yet.
  const holders = page.getByRole('region', { name: 'Whose move it is' });
  await expect(holders.getByText('Next move: The customer')).toBeVisible();
  await expect(holders.getByText('Next move: Operations')).toBeVisible();
  await expect(holders.getByRole('link', { name: /Unassigned leads/ })).toHaveAttribute('href', '/orders/unassigned');
  // What needs a look in the first list, everything else in the second, with whose order it is.
  await expect(todo(page).getByRole('heading', { name: /^To look at/ })).toBeVisible();
  await expect(waiting(page).getByRole('heading', { name: /^Running as planned/ })).toBeVisible();
  const planned = row(waiting(page), 'Wanda Waiting');
  await expect(planned.getByText('Sales: Alex Sales')).toBeVisible();
  await expect(planned.getByRole('link')).toHaveAttribute('href', /^\/orders\/ord_\w+$/);
  await expect(page.locator('#todo li, #waiting li').filter({ hasText: 'Olga Opsdesk' }).getByText('Next move: Operations')).toBeVisible();
  await shot(page, '86-workbench-overview');

  // The same page in Chinese: what the rules say is told in Chinese, what a person wrote stays as written.
  await useChinese(page);
  await page.goto('/work');
  await expect(page.getByRole('heading', { name: '工作台', level: 1 })).toBeVisible();
  await expect(todo(page).getByRole('heading', { name: /^需要过问/ })).toBeVisible();
  await expect(waiting(page).getByRole('heading', { name: /^按计划进行/ })).toBeVisible();
  const zh = row(waiting(page), 'Wanda Waiting');
  await expect(zh.getByText('了解需求', { exact: true })).toBeVisible();
  // How the customer stands says most about the wait, so it is next to the status; whose move it is and what is planned follow in small.
  await expect(zh.getByText('联系过 1 次', { exact: true })).toBeVisible();
  await expect(zh.getByText(/^下一步：客户 · 已安排：Call back about the roof，/)).toBeVisible();
  await expect(zh.getByText('销售：Alex Sales')).toBeVisible();
  await context.close();
});

test('somebody with several kinds of work changes between them at the top', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'owner');
  await page.goto('/work');
  const sides = page.getByRole('navigation', { name: 'Sections' });
  await expect(sides.getByRole('link')).toHaveText([/^Overview/, /^Sales/, /^Operations/, /^Finance/]);
  await expect(sides.getByRole('link', { name: /^Overview/ })).toHaveAttribute('aria-current', 'page');

  await sides.getByRole('link', { name: /^Operations/ }).click();
  await expect(page).toHaveURL(/\/work\?side=ops$/);
  await expect(sides.getByRole('link', { name: /^Operations/ })).toHaveAttribute('aria-current', 'page');
  // Operations' side is every job, whoever reads it.
  await expect(row(todo(page), 'Olga Opsdesk').getByRole('link')).toHaveAttribute('href', new RegExp(`^/ops/orders/${olgaId}`));

  await sides.getByRole('link', { name: /^Sales/ }).click();
  await expect(page).toHaveURL(/\/work\?side=sales$/);
  await expect(todo(page).getByRole('heading', { name: /^To do now/ })).toBeVisible();
  // Their own orders only: Alex's are not among them.
  await expect(page.locator('#todo li, #waiting li').filter({ hasText: 'Wanda Waiting' })).toHaveCount(0);

  // Finance's side is the money of the jobs, whoever reads it.
  await sides.getByRole('link', { name: /^Finance/ }).click();
  await expect(page).toHaveURL(/\/work\?side=finance$/);
  await expect(sides.getByRole('link', { name: /^Finance/ })).toHaveAttribute('aria-current', 'page');
  await expect(todo(page).getByRole('heading', { name: /^To do now/ })).toBeVisible();
  await context.close();
});

test('the workbench is a board too: a column for each milestone, the orders in it by status, and the choice is kept', async ({ browser }) => {
  // The lists come first, as they always did. The switch at the top right changes to the board.
  const alex = await signIn(browser, 'alex');
  await alex.page.goto('/work');
  const views = alex.page.getByRole('group', { name: 'View' });
  await expect(views.getByRole('link', { name: 'List' })).toHaveAttribute('aria-current', 'true');
  await expect(board(alex.page)).toHaveCount(0);
  await views.getByRole('link', { name: 'Board' }).click();
  await expect(alex.page).toHaveURL(/\/work\?view=board$/);
  await expect(views.getByRole('link', { name: 'Board' })).toHaveAttribute('aria-current', 'true');
  await expect(todo(alex.page)).toHaveCount(0);

  // The columns are the milestones of the line on every order, from the proposal to the balance,
  // whether an order stands in them or not.
  expect((await columnNames(board(alex.page))).slice(0, 6)).toEqual(['Proposal', 'Deposit', 'Handover', 'Goods', 'Installation', 'Balance']);
  // An order stands in the column of the milestone it works towards, under its status. This one
  // waits for the day that was planned for it: no dot, and the plan in words.
  const proposal = column(board(alex.page), 'Proposal');
  const wandas = card(proposal, 'Wanda Waiting');
  await expect(proposal.getByRole('link', { name: /^Qualifying/ })).toBeVisible();
  await expect(wandas.getByText(/Planned: Call back about the roof, /)).toBeVisible();
  await expect(wandas.getByRole('link')).toHaveAttribute('href', /^\/orders\/ord_\w+$/);
  // An order that is with operations stays on the salesperson's board, further along the line.
  const goods = column(board(alex.page), 'Goods');
  await expect(goods.getByRole('link', { name: /^Not ordered yet/ })).toBeVisible();
  await expect(card(goods, 'Olga Opsdesk').getByRole('link')).toHaveAttribute('href', new RegExp(`^/orders/${olgaId}`));
  await shot(alex.page, '90-workbench-board');

  // A status on the board leads to the list of the orders at that status.
  await proposal.getByRole('link', { name: /^Qualifying/ }).click();
  await expect(alex.page).toHaveURL(/\/work\?status=FOLLOW_UP&view=list$/);
  await expect(row(waiting(alex.page), 'Wanda Waiting')).toBeVisible();
  await expect(alex.page.getByRole('navigation', { name: 'Orders by status' }).getByRole('link', { name: /^Qualifying/ })).toHaveAttribute('aria-current', 'true');

  // The choice is kept: the workbench comes up as a board again, until the lists are chosen.
  await alex.page.goto('/work');
  await expect(board(alex.page)).toBeVisible();
  await expect(views.getByRole('link', { name: 'Board' })).toHaveAttribute('aria-current', 'true');
  await views.getByRole('link', { name: 'List' }).click();
  await expect(alex.page).toHaveURL(/\/work\?view=list$/);
  await alex.page.goto('/work');
  await expect(todo(alex.page)).toBeVisible();
  await expect(board(alex.page)).toHaveCount(0);
  await alex.context.close();

  // Operations' board starts at the handover. A job with something to do has a dot and says the
  // first thing, as its row in the list does, and leads to the same place on the job.
  const { context, page } = await signIn(browser, 'owner');
  await page.goto('/work?side=ops');
  const inList = row(todo(page), 'Olga Opsdesk');
  const firstThing = (await inList.locator('a span.font-medium').first().innerText()).split('\n')[0]!.trim();
  const place = (await inList.getByRole('link').getAttribute('href'))!;
  await page.getByRole('group', { name: 'View' }).getByRole('link', { name: 'Board' }).click();
  await expect(page).toHaveURL(/\/work\?side=ops&view=board$/);
  expect((await columnNames(board(page))).slice(0, 4)).toEqual(['Handover', 'Goods', 'Installation', 'Balance']);
  const job = card(column(board(page), 'Goods'), 'Olga Opsdesk');
  await expect(job.getByText(firstThing, { exact: true })).toBeVisible();
  await expect(job.getByText(/ · Alex Sales$/)).toBeVisible();
  await expect(job.getByRole('link')).toHaveAttribute('href', place);
  await expect(column(board(page), 'Goods').getByText(/^\d+ to do now$/)).toBeVisible();

  // The view goes along from one side to the next. The managers' board is every order, with
  // whose it is first; a card leads to the order. Finance's side has lists only.
  const sides = page.getByRole('navigation', { name: 'Sections' });
  await sides.getByRole('link', { name: /^Overview/ }).click();
  await expect(page).toHaveURL(/\/work\?view=board$/);
  const every = card(column(board(page), 'Proposal'), 'Wanda Waiting');
  await expect(every.getByText(/^Alex Sales · /)).toBeVisible();
  await expect(every.getByRole('link')).toHaveAttribute('href', /^\/orders\/ord_\w+$/);
  await sides.getByRole('link', { name: /^Finance/ }).click();
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);
  await expect(board(page)).toHaveCount(0);
  await expect(todo(page).getByRole('heading', { name: /^To do now/ })).toBeVisible();

  // In Chinese the board is in Chinese; what a person wrote stays as written.
  await useChinese(page);
  await page.goto('/work?view=board');
  await expect(page.getByRole('group', { name: '视图' }).getByRole('link', { name: '看板' })).toHaveAttribute('aria-current', 'true');
  const zh = board(page, '按节点排列的订单');
  expect((await columnNames(zh)).slice(0, 6)).toEqual(['方案', '定金', '交接', '货', '安装', '尾款']);
  await expect(column(zh, '方案').getByRole('link', { name: /^了解需求/ })).toBeVisible();
  await expect(card(column(zh, '方案'), 'Wanda Waiting').getByText(/已安排：Call back about the roof，/)).toBeVisible();
  await expect(column(zh, '货').getByRole('link', { name: /^未订货/ })).toBeVisible();
  await context.close();
});

test('after-sales starts on the workbench: a request to answer, and whom it is with once it is passed on', async ({ browser }) => {
  const SUBJECT = 'When does the installer come?';
  const sue = await signIn(browser, 'support');
  await sue.page.goto('/');
  await expect(sue.page).toHaveURL(/\/work$/);
  await expect(sue.page.getByRole('heading', { name: 'Workbench', level: 1 })).toBeVisible();
  await expect(sue.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Workbench' })).toHaveAttribute('aria-current', 'page');
  // Requests are not orders: there is no status to count them by.
  await expect(sue.page.getByRole('navigation', { name: 'Orders by step' })).toHaveCount(0);
  await expect(sue.page.getByRole('navigation', { name: 'Orders by status' })).toHaveCount(0);

  // A call is taken down on the customer's page.
  await sue.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Customers' }).click();
  await sue.page.getByLabel('Search', { exact: true }).fill('Opsdesk');
  await sue.page.getByRole('button', { name: 'Search', exact: true }).click();
  await sue.page.getByRole('link', { name: 'Olga Opsdesk' }).click();
  await sue.page.waitForURL(/\/customers\/cus_/);
  await sue.page.getByRole('button', { name: 'Enter a request' }).click();
  const enter = sue.page.getByRole('dialog');
  await enter.getByLabel('What it is about').fill(SUBJECT);
  await enter.getByLabel('What they said').fill('Nobody has called about a day yet.');
  await enter.getByRole('button', { name: 'Enter the request' }).click();
  await sue.page.waitForURL(/\/support\/srq_/);
  const request = new URL(sue.page.url()).pathname;

  // It is theirs to answer: in the first list, in the customer's words, leading to the request.
  await sue.page.goto('/work');
  const asked = row(todo(sue.page), SUBJECT);
  await expect(asked.getByText('Answer what the customer asked')).toBeVisible();
  await expect(asked.getByText('Olga Opsdesk')).toBeVisible();
  await expect(asked.getByText('After-sales request')).toBeVisible();
  await expect(asked.getByRole('link')).toHaveAttribute('href', request);
  await shot(sue.page, '87-workbench-after-sales');
  await asked.getByRole('link').click();
  await sue.page.waitForURL((url) => url.pathname === request);

  // Passed on to operations, after-sales follows it in the second list.
  await sue.page.getByRole('button', { name: 'Pass on' }).click();
  const pass = sue.page.getByRole('dialog');
  await pass.getByLabel('To', { exact: true }).selectOption({ label: 'Operations' });
  await pass.getByLabel('What they should know').fill('Please tell the customer the day.');
  await pass.getByRole('button', { name: 'Pass on' }).click();
  await expect(pass).toBeHidden();
  await sue.page.goto('/work');
  await expect(row(todo(sue.page), SUBJECT)).toHaveCount(0);
  await expect(row(waiting(sue.page), SUBJECT).getByText('With Operations')).toBeVisible();
  await sue.context.close();

  // Operations has it among what there is to do, before the jobs: a customer is waiting for an answer.
  const ops = await signIn(browser, 'ops');
  await ops.page.goto('/work');
  const theirs = row(todo(ops.page), SUBJECT);
  await expect(theirs.getByText('Answer what the customer asked')).toBeVisible();
  const places = await todo(ops.page).getByRole('listitem').getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
  expect(places.indexOf(request)).toBeGreaterThanOrEqual(0);
  expect(places.indexOf(request)).toBeLessThan(places.findIndex((href) => href.startsWith('/ops/orders/')));
  // A request is not an order: on the board it stands above the columns, and leads to the same place.
  await ops.page.goto('/work?view=board');
  const above = ops.page.locator('#requests').getByRole('listitem').filter({ hasText: SUBJECT });
  await expect(above.getByText('Answer what the customer asked')).toBeVisible();
  await expect(above.getByRole('link')).toHaveAttribute('href', request);
  await expect(board(ops.page).getByText(SUBJECT)).toHaveCount(0);
  await ops.context.close();
});

test('finance starts on the workbench: a deposit to pay back, at its row among the refunds', async ({ browser }) => {
  // Operations cancels the job, and the deposit is to be paid back.
  const ops = await signIn(browser, 'ops');
  await ops.page.goto(`/ops/orders/${olgaId}`);
  await (await openMore(ops.page)).getByRole('button', { name: 'Cancel order' }).click();
  const cancel = ops.page.getByRole('dialog');
  await cancel.getByLabel('Why is the order being cancelled?').fill('The customer is moving house.');
  await cancel.getByLabel('Deposit refund').selectOption({ label: 'Refund to be paid (finance will be notified)' });
  await cancel.getByRole('button', { name: 'Cancel order' }).click();
  await expect(ops.page.getByText('This order was cancelled')).toBeVisible();
  await ops.context.close();

  const { context, page } = await signIn(browser, 'fin');
  await page.goto('/');
  await expect(page).toHaveURL(/\/work$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Workbench' })).toHaveAttribute('aria-current', 'page');
  const refund = row(todo(page), 'Olga Opsdesk');
  await expect(refund.getByText('Pay the deposit back')).toBeVisible();
  await expect(refund.getByText(/^Cancelled on \d+ \w+ \d{4}$/)).toBeVisible();
  await expect(refund.getByText('Do this first')).toBeVisible();
  await expect(refund.getByText('Sales: Alex Sales')).toBeVisible();
  await shot(page, '88-workbench-finance');

  // The numbers above count finance's work by its kind, always the four kinds, and narrow the lists to one of them.
  const money = page.getByRole('navigation', { name: 'Work by kind' });
  for (const [i, name] of ['Everything', 'Refunds', 'Balances', 'Invoices', 'Costs'].entries()) await expect(money.getByRole('link').nth(i)).toHaveAccessibleName(new RegExp(`^${name}: \\d`));
  await money.getByRole('link', { name: /^Refunds: / }).click();
  await expect(page).toHaveURL(/\/work\?at=refund$/);
  await expect(money.getByRole('link', { name: /^Refunds: / })).toHaveAttribute('aria-current', 'true');
  await expect(refund.getByText('Pay the deposit back')).toBeVisible();
  expect(await todo(page).locator('li').count()).toBe(await todo(page).locator('li').filter({ hasText: 'Pay the deposit back' }).count());
  await expect(waiting(page).locator('li')).toHaveCount(0);
  await money.getByRole('link', { name: /^Everything: / }).click();
  await expect(page).toHaveURL(/\/work$/);

  // The row leads to where the refund is marked as paid: the order's own row among the refunds.
  await refund.getByRole('link').click();
  await page.waitForURL((url) => `${url.pathname}${url.search}${url.hash}` === `/finance?tab=refunds#${olgaId}`);
  await expect(page.locator(`#${olgaId}`).getByRole('button', { name: 'Mark as refunded' })).toBeVisible();

  // In Chinese the same row says the same.
  await useChinese(page);
  await page.goto('/work');
  await expect(page.getByRole('heading', { name: '工作台', level: 1 })).toBeVisible();
  const zh = row(todo(page), 'Olga Opsdesk');
  await expect(zh.getByText('退还定金')).toBeVisible();
  await expect(zh.getByText(/^\d{4}年\d+月\d+日取消$/)).toBeVisible();
  await expect(zh.getByText('已取消', { exact: true })).toBeVisible();
  await context.close();
});

// ---- the list of orders and the menu at the side: what every page of work is reached through

test('the list of orders: a tab for each kind, filters in one row that apply at once, and rows that keep to the page', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'manager');
  await page.goto('/orders');
  const listed = (name: string) => page.getByRole('row').filter({ hasText: name });
  // Which orders are listed is chosen by a tab, in sight, and not inside a list to open.
  const kinds = page.getByRole('navigation', { name: 'Sections' });
  await expect(kinds.getByRole('link')).toHaveText(['With sales', 'On hold', 'With operations', 'Completed', 'Lost', 'Cancelled', 'Everything']);
  await expect(kinds.getByRole('link', { name: 'With sales' })).toHaveAttribute('aria-current', 'page');
  await expect(listed('Wanda Waiting')).toBeVisible();
  await expect(listed('Olga Opsdesk')).toHaveCount(0);
  await kinds.getByRole('link', { name: 'Cancelled' }).click();
  await expect(page).toHaveURL(/\/orders\?view=cancelled$/);
  await expect(kinds.getByRole('link', { name: 'Cancelled' })).toHaveAttribute('aria-current', 'page');
  await expect(listed('Olga Opsdesk')).toBeVisible();
  await expect(listed('Wanda Waiting')).toHaveCount(0);
  await kinds.getByRole('link', { name: 'Everything' }).click();
  await expect(page).toHaveURL(/\/orders\?view=all$/);

  // A filter applies as soon as it is chosen, and the words are searched in the kind that is open.
  const salesperson = page.getByLabel('Salesperson');
  const search = page.getByLabel('Search', { exact: true });
  const alex = (await salesperson.locator('option').allTextContents()).find((text) => text.startsWith('Alex Sales'))!;
  await salesperson.selectOption({ label: alex });
  await expect(page).toHaveURL(/owner=usr_/);
  await search.fill('Bench Rd');
  await search.press('Enter');
  await expect(page).toHaveURL(/q=Bench\+Rd.*owner=usr_.*view=all/);
  await expect(listed('Wanda Waiting')).toBeVisible();
  await expect(listed('Olga Opsdesk')).toBeVisible();

  // What matters first stands first: who it is, where the order stands, what comes next and on which day.
  await expect(page.getByRole('columnheader')).toHaveText(['Order', 'Status', 'Next step', 'Last activity', 'Contact', 'Address', 'Salesperson', 'Lead source']);
  const cell = (n: number) => listed('Wanda Waiting').getByRole('cell').nth(n);
  await expect(cell(0).getByRole('link', { name: 'Wanda Waiting' })).toBeVisible();
  await expect(cell(1).getByText('Qualifying', { exact: true })).toBeVisible();
  await expect(cell(1).getByText('Contacted once', { exact: true })).toBeVisible();
  await expect(cell(2)).toHaveText(/^Call back about the roof\d+ \w+ \d{4}$/);
  // The address is on two lines, the street above the suburb, and the source is what the salesperson recorded.
  await expect(cell(5).locator('div')).toHaveText(['1 Bench Rd', 'Ryde NSW 2112']);
  await expect(cell(6)).toHaveText('Alex Sales');
  await expect(cell(7)).toHaveText('Partner');
  // However long the texts are, the table keeps to the width of the page.
  expect(await page.locator('table').evaluate((table) => table.parentElement!.scrollWidth <= table.parentElement!.clientWidth)).toBe(true);
  await shot(page, '91-orders-list');

  // Clearing the filters clears what they show as well, and the kind of orders stays.
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/orders\?view=all$/);
  await expect(search).toHaveValue('');
  await expect(salesperson).toHaveValue('');
  await expect(page.getByRole('link', { name: 'Clear filters' })).toHaveCount(0);
  await context.close();
});

test('the groups of the menu fold away: the choice is kept, and what waits behind a folded group is still counted', async ({ browser }) => {
  // A lead nobody has yet, so that the group of sales has something that waits.
  const res = await fetch(`${E2E.baseURL}/api/intake/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state().intakeToken}` }, body: JSON.stringify({ leads: [person(3, 'Fiona', 'Folded')] }) });
  expect(res.status).toBe(200);

  const { context, page } = await signIn(browser, 'owner');
  // On the workbench, which belongs to no group: a group that is folded then shows nothing but its title.
  await page.goto('/work');
  const menu = page.getByRole('navigation', { name: 'Main' });
  const group = (name: string) => menu.getByRole('button', { name: new RegExp(`^${name}`) });
  // Every group is open at first but the settings: they are needed rarely, and are the longest group.
  for (const name of ['Sales', 'Finance', 'Operations', 'Customer care']) await expect(group(name)).toHaveAttribute('aria-expanded', 'true');
  await expect(group('Administration')).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Users' })).toHaveCount(0);
  await group('Administration').click();
  await expect(group('Administration')).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Users' })).toBeVisible();

  // Folding a group takes its entries away, and its title carries the sum of what waits in them.
  const sales = menu.locator('#nav-sales').getByRole('link');
  await expect(sales.filter({ hasText: 'Unassigned leads' })).toContainText(/\d/);
  const waits = (await sales.allTextContents()).reduce((sum, text) => sum + Number(/(\d+)$/.exec(text.trim())?.[1] ?? 0), 0);
  expect(waits).toBeGreaterThan(0);
  await group('Sales').click();
  await expect(group('Sales')).toHaveAttribute('aria-expanded', 'false');
  await expect(sales).toHaveCount(0);
  await expect(group('Sales')).toHaveText(new RegExp(`^Sales\\s*${waits}$`));
  await shot(page, '92-menu-folded');

  // The choice is kept on this browser: the page comes with the same groups folded.
  await page.reload();
  await expect(group('Sales')).toHaveAttribute('aria-expanded', 'false');
  await expect(group('Administration')).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Users' })).toBeVisible();
  // On a page of a folded group its own entry stays, so that nobody loses their place.
  await page.goto('/orders');
  await expect(sales).toHaveText(['All orders']);
  await expect(sales).toHaveAttribute('aria-current', 'page');
  await group('Sales').click();
  await expect(menu.getByRole('link', { name: /Unassigned leads/ })).toBeVisible();
  await expect(group('Sales')).toHaveText('Sales');
  await context.close();
});
