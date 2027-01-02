import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { E2E, modelEnv, xeroEnv, zohoEnv, type E2EState } from '../env';

export const state = (): E2EState => JSON.parse(readFileSync(E2E.stateFile, 'utf8')) as E2EState;

// The application limits how many sign-ins it accepts from one address in ten minutes, and every
// test comes from the same one. So each person signs in once per run; later tests start from the
// session that sign-in left behind, in a browser context of their own.
const sessions = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>();

/** A fresh browser context signed in as one of the prepared users, on the page they land on after signing in. */
/**
 * Where the tests begin for each kind of person: the list they work from. Signing in leads to
 * the workbench, which has tests of its own (with-workbench.spec.ts). The other tests are about
 * what is on the lists and behind them, so they start there.
 */
const START: Partial<Record<keyof E2EState['users'], string>> = { admin: '/dashboard', manager: '/dashboard', owner: '/dashboard', sam: '/orders', alex: '/orders', ops: '/ops', fin: '/finance', support: '/support' };

export async function signIn(browser: Browser, who: keyof E2EState['users']): Promise<{ context: BrowserContext; page: Page }> {
  const saved = sessions.get(who);
  if (saved) {
    const context = await browser.newContext({ storageState: saved });
    const page = await context.newPage();
    await page.goto(START[who] ?? '/');
    await page.waitForURL((url) => url.pathname !== '/' && url.pathname !== '/login');
    return { context, page };
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(state().users[who].email);
  await page.getByLabel('Password').fill(E2E.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname !== '/login');
  sessions.set(who, await context.storageState());
  const start = START[who];
  if (start) await page.goto(start);
  return { context, page };
}

/** Runs one of the scripts next to these tests, against the same database and stand-ins as the application, and returns what it prints. */
export function runScript<T>(script: string, args: string[] = []): T {
  const out = execFileSync('pnpm', ['exec', 'tsx', `scripts/${script}`, ...args], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    env: { ...process.env, DATABASE_URL: E2E.databaseUrl, STORAGE_DIR: E2E.storageDir, APP_URL: E2E.baseURL, ...zohoEnv, ...modelEnv, ...xeroEnv },
    encoding: 'utf8',
  });
  return JSON.parse(out.trim().split('\n').pop()!) as T;
}

/** Reads the mailboxes once, as the worker does every minute. */
export const readMailboxes = () => runScript<{ mailboxes: number; stored: number; failed: number }>('sync-mail.ts');

/** What the CRM has sent through the stand-in for Zoho so far, the last message last. */
export const sentByCrm = async () => (await (await fetch(`${E2E.zohoUrl}/__test/sent`)).json()) as { from: string; to: string[]; subject: string; content: string; attachments: string[]; replyTo: string | null }[];

/**
 * Chooses a model in the field that searches the catalogue: types, and takes the entry with this
 * name out of the list below it. Gives back the entry, as it read before it was taken.
 */
export async function chooseModel(field: Locator, name: string, typed = name): Promise<string> {
  await field.fill(typed);
  const entry = field.page().getByRole('listbox', { name: 'Models' }).getByRole('option').filter({ has: field.page().getByText(name, { exact: true }) });
  const reads = await entry.innerText();
  await entry.click();
  // What is chosen stands in place of the field.
  await expect(field.page().getByRole('button', { name: `Choose another than ${name}`, exact: true }).filter({ visible: true })).toBeVisible();
  return reads;
}

/** Opens a section of an order, or of whatever else has them. */
export async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'page');
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

/** A small valid PNG whose bytes depend on the seed, so every test image is a different file. */
export function png(seed: number, size = 48): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) {
    row[1 + x * 3] = (seed * 37 + x * 3) % 256;
    row[2 + x * 3] = (seed * 91) % 256;
    row[3 + x * 3] = (seed * 53 + x) % 256;
  }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function pdf(label: string): Buffer {
  return Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);
}

export const file = (name: string, buffer: Buffer, mimeType: string) => ({ name, mimeType, buffer });

/** Full-page screenshot kept in e2e/screenshots as a record of what the screens look like. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(E2E.screenshotDir, `${name}.png`), fullPage: true });
}

/** The folder card of one document type on the Documents tab. */
export function folder(page: Page, title: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: new RegExp(`^${title}`) }) });
}

export async function expectStage(page: Page, label: string): Promise<void> {
  await expect(page.locator('h1')).toContainText(label);
}

/**
 * What the app says in its frame once a step taken in a dialog went through. The dialog closes and
 * keeps its own copy of the words out of sight, so the words are looked for where they are shown.
 */
/**
 * A window shows all of what is in it: none of its text runs past its edge. One that opens from a
 * table row could inherit the row's "do not wrap".
 */
export async function expectNothingCutOff(dialog: Locator): Promise<void> {
  expect(await dialog.evaluate((el) => [el, ...el.children].every((part) => part.scrollWidth <= part.clientWidth + 1))).toBe(true);
}

export async function expectSaid(page: Page, words: string | RegExp): Promise<void> {
  await expect(page.getByRole('status').filter({ has: page.getByRole('button', { name: 'Dismiss' }) }).getByText(words)).toBeVisible();
}

/** A refusal of something that was asked for from a menu: said on the page as well, in red, because the menu has closed by then. */
export async function expectRefused(page: Page, words: string | RegExp): Promise<void> {
  await expect(page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Dismiss' }) }).getByText(words)).toBeVisible();
}

/** In the form that opens a job: the lead source that was filled in by itself is wrong, and this is the right one. */
export async function correctLeadSource(form: Page | Locator, source: string, who?: string): Promise<void> {
  await form.getByRole('button', { name: 'Change the lead source' }).click();
  await form.getByLabel('Lead source', { exact: true }).selectOption({ label: source });
  if (who) await form.getByLabel(/^Who exactly/).fill(who);
}

/** Opens what a record page keeps behind a button such as "More": what is rarely done, and what ends or undoes something. Gives back the entries. */
export async function openMore(page: Page, name = 'More'): Promise<Locator> {
  await page.getByRole('button', { name, exact: true }).click();
  const entries = page.getByRole('group', { name, exact: true });
  await expect(entries).toBeVisible();
  return entries;
}

/** The card with the story of an order or a customer: a line for each step, and a line for each thing that happened. */
export const timeline = (page: Page): Locator => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Timeline', exact: true }) });

/** Opens every step of the story, so that all of its lines can be read. On its own it shows the last few of the step the order is at. */
export async function wholeStory(page: Page): Promise<Locator> {
  const card = timeline(page);
  await card.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Fold', exact: true })).toBeVisible();
  return card;
}

/** The line of something that happened, by its words: the newest one with them. It is in sight once its step is open. */
export const storyLine = (page: Page, words: string | RegExp): Locator => timeline(page).locator('summary').filter({ hasText: words }).first();

/** Writes down a call, a message or a note in the window the timeline has for it. */
export async function logActivity(page: Page, kind: string, words: string): Promise<void> {
  await page.getByRole('button', { name: 'Log activity', exact: true }).click();
  const window = page.getByRole('dialog');
  await window.getByRole('radio', { name: kind, exact: true }).click();
  await window.getByRole('textbox', { name: kind === 'Note' ? 'Note' : 'What happened', exact: true }).fill(words);
  await window.getByRole('button', { name: 'Add to timeline' }).click();
  await expect(window).toBeHidden();
}

/** The lines of a job on operations' page. Each has a light, what is on record, what is to do on it, and its own window. */
export type JobLine = 'goods' | 'ca' | 'stc' | 'delivery' | 'install' | 'certificate' | 'rebate' | 'balance';
export const jobLine = (page: Page, line: JobLine): Locator => page.locator(`#job-item-${line}`);

/** Changes one line of a job from its own window: opened by the button of that name, filled in, saved. The window closes once the save is taken. */
export async function saveJobLine(page: Page, line: JobLine, opens: string, fill: (window: Locator) => Promise<unknown>): Promise<void> {
  await jobLine(page, line).getByRole('button', { name: opens, exact: true }).click();
  const window = page.getByRole('dialog');
  await fill(window);
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window).toBeHidden();
}

/**
 * Writes into the message editor of a compose form as a person would: a blank line in `text`
 * starts a new paragraph (Enter), a single line break stays a line break (Shift+Enter).
 * Whatever was in the editor is replaced.
 */
export async function writeMessage(editor: Locator, text: string): Promise<void> {
  await editor.click();
  await editor.press('ControlOrMeta+a');
  await editor.press('Delete');
  for (const [i, paragraph] of text.split(/\n{2,}/).entries()) {
    if (i > 0) await editor.press('Enter');
    for (const [j, line] of paragraph.split('\n').entries()) {
      if (j > 0) await editor.press('Shift+Enter');
      await editor.page().keyboard.insertText(line);
    }
  }
}

/** The message editor's text as it reads: paragraphs apart by a blank line. */
export const messageText = (editor: Locator): Promise<string> => editor.innerText().then((t) => t.replace(/\n{3,}/g, '\n\n').trim());
