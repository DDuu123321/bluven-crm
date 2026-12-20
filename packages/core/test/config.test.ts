// Which service the assistant uses, from the server's environment, how addresses from it are
// described, and what the single container checks and does before it starts anything.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getConfig, hostOf, missingOfPair, resetConfigCache } from '../src';

const NAMES = ['AI_PROVIDER', 'GEMINI_API_KEY', 'GEMINI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'AI_MODEL'] as const;
type Name = (typeof NAMES)[number];
const saved = new Map<Name, string | undefined>();

beforeAll(() => {
  // The repository's .env is read once, the first time; after that it cannot fill anything in behind the tests.
  getConfig();
});

beforeEach(() => {
  for (const name of NAMES) {
    saved.set(name, process.env[name]);
    process.env[name] = '';
  }
  resetConfigCache();
});

afterEach(() => {
  for (const name of NAMES) {
    const value = saved.get(name);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetConfigCache();
});

function assistantWith(env: Partial<Record<Name, string>>) {
  Object.assign(process.env, env);
  resetConfigCache();
  return getConfig().ai;
}

describe('the assistant’s service', () => {
  it('is Gemini when nothing is set, and off for want of its key', () => {
    expect(assistantWith({})).toEqual({ provider: 'gemini', apiKey: '', model: 'gemini-4-hydrogen', baseUrl: '', problem: '' });
  });

  it('is Gemini with its key, on the model the documents recommend', () => {
    expect(assistantWith({ GEMINI_API_KEY: ' test-gemini-key ' })).toEqual({ provider: 'gemini', apiKey: 'test-gemini-key', model: 'gemini-4-hydrogen', baseUrl: '', problem: '' });
  });

  it('is Anthropic when only its key is set, on the model it had before', () => {
    expect(assistantWith({ ANTHROPIC_API_KEY: 'test-anthropic-key' })).toEqual({ provider: 'anthropic', apiKey: 'test-anthropic-key', model: 'claude-opus-5-5', baseUrl: '', problem: '' });
  });

  it('is Gemini when both keys are set, unless AI_PROVIDER names Anthropic', () => {
    expect(assistantWith({ GEMINI_API_KEY: 'test-gemini-key', ANTHROPIC_API_KEY: 'test-anthropic-key' })).toMatchObject({ provider: 'gemini', apiKey: 'test-gemini-key' });
    expect(assistantWith({ AI_PROVIDER: ' Anthropic ' })).toMatchObject({ provider: 'anthropic', apiKey: 'test-anthropic-key', model: 'claude-opus-5-5' });
  });

  it('follows AI_PROVIDER even when the key it needs is missing: the assistant is then off, not on the other service', () => {
    expect(assistantWith({ AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: 'test-anthropic-key' })).toMatchObject({ provider: 'gemini', apiKey: '', problem: '' });
    expect(assistantWith({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: 'test-gemini-key' })).toMatchObject({ provider: 'anthropic', apiKey: '' });
  });

  it('takes AI_MODEL and the address of the chosen service only', () => {
    expect(assistantWith({ GEMINI_API_KEY: 'k', AI_MODEL: 'gemini-3.5-flash-lite', GEMINI_BASE_URL: 'https://gateway.example/gemini//', ANTHROPIC_BASE_URL: 'https://gateway.example/anthropic' })).toMatchObject({
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      baseUrl: 'https://gateway.example/gemini',
    });
    expect(assistantWith({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', AI_MODEL: 'claude-sonnet-5-5' })).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: 'https://gateway.example/anthropic' });
  });

  it('is off, and says why, when AI_PROVIDER names neither service, without repeating what it says', () => {
    // A key pasted into the wrong variable would otherwise end up on a page and in the logs.
    const ai = assistantWith({ AI_PROVIDER: 'test-key-in-the-wrong-place', GEMINI_API_KEY: 'test-gemini-key', ANTHROPIC_API_KEY: 'test-anthropic-key' });
    expect(ai).toMatchObject({ provider: null, apiKey: '', baseUrl: '' });
    expect(ai.problem).toContain('AI_PROVIDER has to be gemini or anthropic');
    expect(ai.problem).not.toContain('wrong-place');
    expect(assistantWith({ AI_PROVIDER: 'openai' })).toMatchObject({ provider: null, apiKey: '' });
  });

  it('takes an empty AI_PROVIDER as not set', () => {
    expect(assistantWith({ AI_PROVIDER: '  ', ANTHROPIC_API_KEY: 'test-anthropic-key' })).toMatchObject({ provider: 'anthropic', apiKey: 'test-anthropic-key', problem: '' });
  });
});

describe('a key that cannot be a key', () => {
  // Each holds more than a key: what was pasted with it, or a placeholder from a template.
  const notKeys: [string, string][] = [
    ['a placeholder in Chinese', '<填你的密钥-test-gemini-key>'],
    ['a space inside', 'test-gemini-key-0000 test-gemini-key-1111'],
    ['a line break', 'test-gemini-key-0000\ntest-gemini-key-1111'],
    ['a placeholder in angle brackets', '<test-gemini-key-placeholder>'],
  ];

  it.each(notKeys)('switches the assistant off with %s, names the variable and says to paste only the key, without repeating it', (_, value) => {
    const ai = assistantWith({ GEMINI_API_KEY: ` ${value} ` });
    // The service stays the one chosen, so that the page names it; with no key it cannot be used.
    expect(ai).toMatchObject({ provider: 'gemini', apiKey: '', model: 'gemini-4-hydrogen', baseUrl: '' });
    expect(ai.problem).toMatch(/^GEMINI_API_KEY is not a key as it stands/);
    expect(ai.problem).toContain('Paste only the key');
    for (const part of [value, ...value.split(/[\s<>]+/).filter(Boolean)]) expect(ai.problem).not.toContain(part);
  });

  it('checks the key of the service that is used, Anthropic’s as well, and does not turn to the other service instead', () => {
    const anthropic = assistantWith({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'test-anthropic-key 0000', GEMINI_API_KEY: 'test-gemini-key' });
    expect(anthropic).toMatchObject({ provider: 'anthropic', apiKey: '', model: 'claude-opus-5-5' });
    expect(anthropic.problem).toMatch(/^ANTHROPIC_API_KEY is not a key as it stands/);
    expect(anthropic.problem).not.toContain('test-anthropic-key');
    // GEMINI_API_KEY holds something, so Gemini is the service chosen: a placeholder there switches the assistant off rather than sending to Anthropic.
    expect(assistantWith({ AI_PROVIDER: '', GEMINI_API_KEY: '<test-gemini-key>', ANTHROPIC_API_KEY: 'test-anthropic-key' })).toMatchObject({ provider: 'gemini', apiKey: '', problem: expect.stringMatching(/^GEMINI_API_KEY/) });
    // A key the service does not use is not looked at.
    expect(assistantWith({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'test-anthropic-key', GEMINI_API_KEY: '<test-gemini-key>' })).toMatchObject({ provider: 'anthropic', apiKey: 'test-anthropic-key', problem: '' });
  });

  it('still takes a normal key, trimmed, with the punctuation keys have', () => {
    expect(assistantWith({ GEMINI_API_KEY: '\n test-Gemini_key.0000-x~y \n' })).toEqual({ provider: 'gemini', apiKey: 'test-Gemini_key.0000-x~y', model: 'gemini-4-hydrogen', baseUrl: '', problem: '' });
    // Angle brackets alone do not make a placeholder.
    expect(assistantWith({ GEMINI_API_KEY: 'test<gemini>key' })).toMatchObject({ apiKey: 'test<gemini>key', problem: '' });
    expect(assistantWith({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'test-anthropic-key-0000' })).toMatchObject({ provider: 'anthropic', apiKey: 'test-anthropic-key-0000', problem: '' });
  });
});

describe('the host of an address from the settings', () => {
  it('is the host of a web address', () => {
    expect(hostOf('https://www.bluven.example/api/crm/leads')).toBe('www.bluven.example');
    expect(hostOf('http://127.0.0.1:3150/api/send-mail')).toBe('127.0.0.1:3150');
  });

  it('says an address is not valid instead of failing, with what was typed cut to 100 characters', () => {
    expect(hostOf('www.bluven.example/api/crm/leads')).toBe('an address that is not valid ("www.bluven.example/api/crm/leads")');
    // Not a web address either: no scheme a request could use, or no host.
    expect(hostOf('localhost:3000')).toBe('an address that is not valid ("localhost:3000")');
    expect(hostOf('mailto:crm@bluven.example')).toBe('an address that is not valid ("mailto:crm@bluven.example")');
    const long = `www.bluven.example/${'x'.repeat(200)}`;
    expect(hostOf(long)).toBe(`an address that is not valid ("${long.slice(0, 100)}…")`);
  });
});

describe('what is said of two settings that only work together', () => {
  it('names the one that is missing when only the other is there, and never a value', () => {
    expect(missingOfPair(['ZOHO_CLIENT_ID', ''], ['ZOHO_CLIENT_SECRET', ''])).toBe('ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET not set');
    expect(missingOfPair(['ZOHO_CLIENT_ID', 'an-id'], ['ZOHO_CLIENT_SECRET', ''])).toBe('ZOHO_CLIENT_ID is set, ZOHO_CLIENT_SECRET is not');
    expect(missingOfPair(['BLUVEN_LEADS_URL', ''], ['BLUVEN_LEADS_KEY', 'a-key-nobody-may-see'])).toBe('BLUVEN_LEADS_KEY is set, BLUVEN_LEADS_URL is not');
  });
});

describe('the address of the CRM, as the single container checks it before it starts', () => {
  const script = fileURLToPath(new URL('../../../deploy/start.mjs', import.meta.url));
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'bluven-start-'));
    writeFileSync(path.join(dir, 'a-file'), '');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** What the start script says with this APP_URL. Uploads are to go inside a file, so an address it takes stops it at the next step, before the database. */
  const startWith = (appUrl: string): string => {
    const run = spawnSync(process.execPath, [script], { env: { DATABASE_URL: 'postgresql://unused@127.0.0.1:1/none', APP_URL: appUrl, STORAGE_DIR: path.join(dir, 'a-file', 'storage') }, encoding: 'utf8', timeout: 20_000 });
    expect(run.status).toBe(1);
    return run.stderr;
  };

  it('takes the address with nothing after the server', () => {
    for (const address of ['https://crm.bluven.example', ' https://crm.bluven.example/ ', 'http://localhost:3000']) expect(startWith(address)).toContain('the storage folder');
  });

  it('does not start without https:// or http://, or with a path, a query, a fragment or a user name after the server, and does not repeat what was set', () => {
    for (const address of ['crm.bluven.example', 'HTTPS://crm.bluven.example', 'https://crm.bluven.example/login', 'https://crm.bluven.example/?', 'https://crm.bluven.example#top', 'https://user:test-password@crm.bluven.example']) {
      const said = startWith(address);
      expect(said).toContain('APP_URL has to be the full address of the CRM and nothing after it');
      expect(said).not.toContain('bluven.example');
    }
  });
});

describe('what else the single container checks before it starts', () => {
  const script = fileURLToPath(new URL('../../../deploy/start.mjs', import.meta.url));
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'bluven-start-'));
    writeFileSync(path.join(dir, 'a-file'), '');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** What the start script says with these settings. Uploads are to go inside a file, so settings it takes stop it at the next step, before the database. */
  const startWith = (settings: Record<string, string>): string => {
    const run = spawnSync(process.execPath, [script], {
      env: { DATABASE_URL: 'postgresql://unused@127.0.0.1:1/none', APP_URL: 'https://crm.bluven.example', STORAGE_DIR: path.join(dir, 'a-file', 'storage'), ...settings },
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(run.status).toBe(1);
    return run.stderr;
  };

  it('takes a time zone the server knows, and an empty one', () => {
    for (const zone of ['Australia/Sydney', ' Australia/Perth ', 'UTC', '']) expect(startWith({ APP_TIMEZONE: zone })).toContain('the storage folder');
  });

  it('does not start with a time zone the server does not know', () => {
    for (const zone of ['Australia/Sidney', 'Sydney', 'AEST+10']) expect(startWith({ APP_TIMEZONE: zone })).toContain('APP_TIMEZONE is not a time zone this server knows');
  });

  it('does not start with an offset in place of a place, which the pages and the database read in opposite directions', () => {
    // All of these are time zones to the server; the database takes +10:00 as ten hours west.
    for (const zone of ['+10:00', '+10', '+1000', ' +10:30 ', '-05:00']) expect(startWith({ APP_TIMEZONE: zone })).toContain('APP_TIMEZONE has to be the name of a place, such as Australia/Sydney');
  });

  it('takes an upload limit that is a number above zero, and an empty one', () => {
    for (const limit of ['200', ' 500 ', '0.5', '']) expect(startWith({ MAX_UPLOAD_MB: limit })).toContain('the storage folder');
  });

  it('does not start with an upload limit that is not a number above zero', () => {
    for (const limit of ['200MB', '200 MB', 'two hundred', '0', '-5', 'Infinity']) expect(startWith({ MAX_UPLOAD_MB: limit })).toContain('MAX_UPLOAD_MB has to be a number of megabytes');
  });
});

describe('what the single container does before the database is there', () => {
  const script = fileURLToPath(new URL('../../../deploy/start.mjs', import.meta.url));
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'bluven-start-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('removes what an interrupted upload left, waits for the database, and leaves at once when asked to stop', async () => {
    const storage = path.join(dir, 'storage');
    mkdirSync(path.join(storage, '.tmp'), { recursive: true });
    writeFileSync(path.join(storage, '.tmp', '1-abc.upload'), 'half a file');
    writeFileSync(path.join(storage, 'kept.pdf'), 'a stored file');
    // Nothing listens on port 1, so the database never answers.
    const child = spawn(process.execPath, [script], {
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: 'postgresql://unused@127.0.0.1:1/none', APP_URL: 'https://crm.bluven.example', STORAGE_DIR: storage },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let said = '';
    const ended = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const waiting = new Promise<void>((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error(`the start script did not get as far as waiting: ${said}`)), 15_000);
      const read = (chunk: Buffer) => {
        said += chunk.toString();
        if (said.includes('waiting for the database at 127.0.0.1:1')) {
          clearTimeout(giveUp);
          resolve();
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
    });
    try {
      await waiting;
      expect(said).toContain('removing 1 unfinished upload left in');
      expect(existsSync(path.join(storage, '.tmp'))).toBe(false);
      expect(existsSync(path.join(storage, 'kept.pdf'))).toBe(true);
      child.kill('SIGTERM');
      expect(await ended).toBe(0);
      expect(said).not.toContain('database migrations');
    } finally {
      child.kill('SIGKILL');
    }
  }, 30_000);
});
