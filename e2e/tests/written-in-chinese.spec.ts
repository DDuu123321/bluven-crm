import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../env';
import { shot, signIn, state } from './helpers';

// The CRM in Chinese: chosen on the sign-in page, kept with the account, on every page, for what
// the services wrote down in English and for what the assistant writes. Letters to customers stay
// as they are. Runs last, on everything the other files left behind.
const HAN = /\p{Script=Han}/u;
/** What reads the same in both languages: names, addresses, abbreviations (the states among them) and the switch itself. */
const SAME = /^(English|Pylon|Xero|Sunny Side Solar Pty Ltd|API token|NMI|ABN|BSB|\{\{\w+\}\}|[A-Z]{2,3}|[^A-Za-z]*|\S+@\S+|Main warehouse|Schedule store|Models store|Pages store|Undo store|Goods store (west|east|10 kWh battery)|Stock store( 5 kW inverter)?|Wes Wiring Electrical|Loose ends store|Loose ends 440 W panel|Lou Send Electrical|Mono 440W solar panels|Backup circuit for the fridge|Freight|(\d+ × )?(Corona 6 kW inverter|Helio 440 W panel))$/;

const useChinese = (page: Page) => page.context().addCookies([{ name: 'language', value: 'zh', url: E2E.baseURL }]);

/** The headings, buttons, labels, column heads and menu entries of a page that have no Chinese in them. */
async function english(page: Page): Promise<string[]> {
  const said = await page.locator('h1, h2, h3, legend, label, th, dt, nav a, nav button, main button').evaluateAll((all) => all.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));
  return [...new Set(said)].filter((text) => text && !HAN.test(text) && !SAME.test(text));
}

test('Chinese is chosen on the sign-in page and goes along with the account', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-AU');
  await page.getByRole('button', { name: '中文' }).click();
  await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  expect(await english(page)).toEqual([]);
  await shot(page, '27-chinese-sign-in');

  // What goes wrong is said in Chinese too.
  await page.getByLabel('邮箱').fill(state().users.alex.email);
  await page.getByLabel('密码').fill('not the password');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('alert').filter({ hasText: HAN })).toBeVisible();

  await page.getByLabel('密码').fill(E2E.password);
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '工作台', level: 1 })).toBeVisible();
  // The number in front is how many notifications are unread.
  await expect(page).toHaveTitle(/^(\(\d+\) )?工作台 · Bluven CRM$/);

  // Another computer, where nobody has chosen anything: the account knows.
  const session = (await context.cookies()).filter((c) => c.name !== 'language');
  const elsewhere = await browser.newContext();
  await elsewhere.addCookies(session);
  const there = await elsewhere.newPage();
  await there.goto('/orders');
  await expect(there.getByRole('heading', { name: '我的订单' })).toBeVisible();
  await elsewhere.close();
  await context.close();
});

const PAGES = {
  admin: ['/dashboard', '/settings/users', '/settings/rules', '/settings/assistant', '/settings/email', '/settings/pylon', '/settings/intake-channels', '/settings/lead-sources', '/settings/lost-reasons', '/settings/checklist', '/settings/email-templates', '/settings/operations', '/settings/company', '/settings/xero', '/audit', '/settings/clear-data'],
  manager: ['/work', '/dashboard', '/orders', '/orders/unassigned', '/orders/new', '/leads/import', '/team', '/costs', '/costs?tab=closed', '/invoices', '/pricing', '/pricing?tab=orders', '/pricing?tab=standard', '/reports/delivery', '/ops/schedule', '/notifications'],
  owner: ['/work', '/work?view=board', '/work?side=sales', '/work?side=ops', '/work?side=ops&view=board', '/work?side=finance', '/orders/unassigned', '/orders/unassigned?tab=history'],
  alex: ['/work', '/dashboard', '/orders', '/orders/unassigned', '/orders/unassigned?q=nobody', '/orders/new', '/notifications', '/account/email', '/account/templates', '/account/password'],
  fin: ['/work', '/finance', '/finance?tab=final', '/finance?tab=closed', '/finance?tab=refunds', '/costs', '/costs?tab=missing', '/costs?tab=closed', '/costs?tab=cancelled', '/invoices', '/invoices?tab=without', '/pricing', '/pricing?tab=orders', '/pricing?tab=standard', '/reports/delivery', '/finance/numbers', '/finance/numbers?begins=WA-&q=nobody', '/notifications'],
  support: ['/work', '/support', '/support?list=passed', '/support?list=closed', '/support?q=Jane', '/installed', '/installed?all=1', '/ops/schedule', '/customers', '/customers?view=all', '/customers?q=nobody', '/notifications', '/account/email'],
  ops: ['/work', '/customers', '/support', '/ops', '/ops?tab=jobs', '/ops?tab=installed', '/ops?tab=returned', '/ops?tab=closed', '/ops/installers', '/ops/schedule', '/ops/purchasing', '/ops/purchasing?tab=orders', '/ops/purchasing/new', '/ops/purchasing/equipment', '/ops/purchasing/equipment?only=1&q=panel', '/ops/purchasing/suppliers', '/ops/purchasing/stock', '/ops/purchasing/stock?only=1', '/installed', '/notifications', '/account/email', '/account/templates'],
} as const;

for (const [who, pages] of Object.entries(PAGES) as [keyof typeof PAGES, readonly string[]][]) {
  test(`every page of ${who} is in Chinese`, async ({ browser }) => {
    const { context, page } = await signIn(browser, who);
    await useChinese(page);
    // Every group of the menu open, the settings as well, so that each of its entries is read.
    await context.addCookies([{ name: 'navfolded', value: 'none', url: E2E.baseURL }]);
    const left: Record<string, string[]> = {};
    for (const path of pages) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      expect(await page.locator('main h1').first().textContent(), path).toMatch(/^\/settings\/(pylon|xero)$/.test(path) ? /^(Pylon|Xero)$/ : HAN);
      const texts = await english(page);
      if (texts.length > 0) left[path] = texts;
    }
    expect(left).toEqual({});
    await context.close();
  });
}

test('finance reads the invoice, the cost and the pricing of one order in Chinese', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'fin');
  await useChinese(page);
  await page.goto('/costs?tab=closed');
  await page.getByRole('row').filter({ hasText: 'Jane Smith' }).getByRole('link').first().click();
  // The list has sections with “成本” in their names as well: they have to be gone first.
  await expect(page.getByRole('heading', { name: 'Jane Smith' })).toBeVisible();
  for (const name of ['成本', '发票', '定价']) {
    const section = page.getByRole('navigation', { name: '分栏' }).getByRole('link', { name, exact: true });
    await section.click();
    await expect(section).toHaveAttribute('aria-current', 'page');
    expect(await english(page), name).toEqual([]);
  }
  await context.close();
});

test('the stock of one model, with everything that came and went, is in Chinese', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await useChinese(page);
  const model = 'Stock store 5 kW inverter';
  await page.goto(`/ops/purchasing/stock?q=${encodeURIComponent(model)}`);
  await page.getByRole('row').filter({ hasText: model }).getByRole('link', { name: model }).click();
  await expect(page.getByRole('heading', { level: 1, name: model })).toBeVisible();
  expect(await english(page)).toEqual([]);
  // What a row of the ledger says comes from the services, in English.
  for (const words of ['盘点', '到货', '其实没到']) await expect(page.locator('#ledger').getByRole('row').filter({ hasText: words }).first()).toBeVisible();
  // So does the window that passes goods from one job to another.
  await page.locator('#jobs').getByRole('button', { name: '转给别的工单' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await english(page)).toEqual([]);
  await context.close();
});

test('an order tells its story in Chinese, and leaves the customer’s words and letters alone', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'ops');
  await useChinese(page);
  await page.goto('/ops?tab=jobs');
  // A row is opened by the name it starts with.
  await page.getByRole('row').filter({ hasText: 'Ava Assist' }).getByRole('link', { name: 'Ava Assist' }).click();
  await expect(page.getByRole('heading', { name: 'Ava Assist' })).toBeVisible();
  expect(await english(page)).toEqual([]);
  // What there is to do on a line comes from the services, in English.
  await expect(page.locator('#job-item-ca').getByText('申请并网', { exact: true })).toBeVisible();
  await shot(page, '28-chinese-order');

  const section = async (name: string | RegExp) => {
    await page.getByRole('navigation', { name: '分栏' }).getByRole('link', { name }).click();
    await expect(page.getByRole('navigation', { name: '分栏' }).getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    expect(await english(page), String(name)).toEqual([]);
  };
  // A number may stand behind the word: what is on order.
  await section(/^货/);
  await section('手续');
  await section('成本');
  await section('发票');
  await section('资料');
  // The timeline was written in English by the services. It stands under the step the order was at, the latest open.
  await section('时间线');
  const latest = page.locator('details[data-story="latest"]');
  await expect(latest.locator('> summary')).toContainText('运营处理中');
  await expect(latest.getByText('运营已接收', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Stage changed', { exact: false })).toHaveCount(0);
  // The assistant wrote its brief in both languages.
  await section('客户和成交');
  await expect(page.getByText('Ava Assist 为 Epping 的家买了一套 6.6 kW 的光伏系统。')).toBeVisible();
  // Letters are for the customer, who reads English.
  await section('邮件');
  await expect(page.getByText('In New South Wales the next step is the application to your network.', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await context.close();
});

test('the salesperson reads where an order stands and how its job is going in Chinese', async ({ browser }) => {
  // The order operations is arranging went to Alex when Sam left.
  const { context, page } = await signIn(browser, 'alex');
  await useChinese(page);
  await page.goto('/orders?view=operations');
  const row = page.getByRole('row').filter({ hasText: 'Ava Assist' });
  await expect(row.getByText('未订货', { exact: true })).toBeVisible();
  // Whose move it is stands in the column of the next step, and nowhere else in the row.
  await expect(row.getByText('等运营处理', { exact: true })).toBeVisible();
  await row.getByRole('link', { name: 'Ava Assist' }).click();
  await expect(page.locator('h1').getByText('未订货', { exact: true })).toBeVisible();
  // The seven milestones, with the day each was reached, and where the order stands now.
  const line = page.getByRole('list', { name: '订单进度' });
  for (const step of ['线索', '方案', '定金', '交接', '货', '安装', '尾款']) await expect(line.getByRole('listitem').filter({ hasText: step })).toHaveCount(1);
  await expect(line.getByRole('listitem').filter({ hasText: '交接' })).toContainText(/\d{4}年\d{1,2}月\d{1,2}日/);
  await expect(line.getByText(/[A-Za-z]{3,}/)).toHaveCount(0);
  expect(await english(page)).toEqual([]);

  // What operations has arranged so far, to read.
  await page.getByRole('navigation', { name: '分栏' }).getByRole('link', { name: '进度', exact: true }).click();
  await expect(page.locator('#job').getByText('工单各项', { exact: true })).toBeVisible();
  expect(await english(page)).toEqual([]);
  // Which warehouse holds some of them already is for operations to read, not for the salesperson.
  const goods = page.locator('#job-item-goods');
  await expect(goods.getByRole('listitem').filter({ hasText: '15 × Mono 440W solar panels' }).getByText('待订', { exact: true })).toBeVisible();
  await expect(goods).not.toContainText('Main warehouse');
  await expect(page.getByText('还没申请')).toBeVisible();
  await shot(page, '69-chinese-progress');
  await context.close();
});

test('after-sales reads a request, the customer and the order in Chinese', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'support');
  await useChinese(page);
  await page.goto('/support?q=The+battery+shows');
  await page.getByRole('main').getByRole('link', { name: 'The battery shows an error' }).click();
  await expect(page.locator('h1').getByText('待处理')).toBeVisible();
  await expect(page.locator('#said').getByText('It says E-204.')).toBeVisible();
  expect(await english(page)).toEqual([]);
  await page.getByRole('button', { name: '转交' }).click();
  await expect(page.getByRole('dialog').getByLabel('转给')).toBeVisible();
  expect(await english(page)).toEqual([]);
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click();
  await shot(page, '47-chinese-request');

  await page.goto(`${page.url().split('?')[0]}?change=1`);
  await expect(page.getByRole('heading', { name: '是哪位客户？' })).toBeVisible();
  expect(await english(page)).toEqual([]);
  await page.locator('#customer').getByRole('link', { name: '查看客户' }).click();
  await page.waitForURL(/\/customers\/cus_/);
  expect(await english(page)).toEqual(['Jane Smith']);
  await page.locator('main').getByRole('link', { name: /^NSW-/ }).first().click();
  await page.waitForURL(/\/support\/orders\/ord_/);
  for (const name of ['概览', '发票', '资料', '邮件', '时间线']) {
    const section = page.getByRole('navigation', { name: '分栏' }).getByRole('link', { name, exact: true });
    await section.click();
    await expect(section).toHaveAttribute('aria-current', 'page');
    expect(await english(page), name).toEqual([]);
  }
  await expect(page.getByText('客户来电：The app shows no production').first()).toBeVisible();
  await context.close();
});

test('and back to English from the menu, for the account as well', async ({ browser }) => {
  const { context, page } = await signIn(browser, 'alex');
  await expect(page.getByRole('heading', { name: '我的订单' })).toBeVisible();
  await page.locator('summary').filter({ hasText: 'Alex Sales' }).click();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'My orders' })).toBeVisible();
  await context.clearCookies({ name: 'language' });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My orders' })).toBeVisible();
  await context.close();
});
