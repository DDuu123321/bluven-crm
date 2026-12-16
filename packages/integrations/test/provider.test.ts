// The model the server is set up to use: Gemini or Anthropic, by the settings.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getConfig, resetConfigCache } from '@bluven/core';
import { AnthropicModel, GeminiModel, assistantConfigured, assistantModel } from '../src';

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

function setUp(env: Partial<Record<Name, string>>): void {
  Object.assign(process.env, env);
  resetConfigCache();
}

describe('the model the assistant uses', () => {
  it('is Gemini by default, the same one while nothing changes, and a new one when the service or the model changes', () => {
    setUp({ GEMINI_API_KEY: 'test-gemini-key' });
    const gemini = assistantModel();
    expect(gemini).toBeInstanceOf(GeminiModel);
    expect(gemini!.name).toBe('gemini-4-hydrogen');
    expect(assistantConfigured()).toBe(true);
    resetConfigCache();
    expect(assistantModel()).toBe(gemini);

    setUp({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'test-anthropic-key' });
    const anthropic = assistantModel();
    expect(anthropic).toBeInstanceOf(AnthropicModel);
    expect(anthropic!.name).toBe('claude-opus-5-5');
    expect(assistantConfigured()).toBe(true);

    setUp({ AI_PROVIDER: 'gemini', AI_MODEL: 'gemini-3.5-flash-lite' });
    const cheaper = assistantModel();
    expect(cheaper).toBeInstanceOf(GeminiModel);
    expect(cheaper).not.toBe(gemini);
    expect(cheaper!.name).toBe('gemini-3.5-flash-lite');
  });

  it('is Anthropic when only its key is set', () => {
    setUp({ ANTHROPIC_API_KEY: 'test-anthropic-key' });
    expect(assistantModel()).toBeInstanceOf(AnthropicModel);
  });

  it('is none while the chosen service has no key, its key cannot be one, or AI_PROVIDER names neither service', () => {
    setUp({});
    expect(assistantModel()).toBeNull();
    expect(assistantConfigured()).toBe(false);

    setUp({ AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: 'test-anthropic-key' });
    expect(assistantModel()).toBeNull();
    expect(assistantConfigured()).toBe(false);

    // A placeholder left in place of the key is never sent to the service as one.
    setUp({ AI_PROVIDER: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '<粘贴密钥>' });
    expect(assistantModel()).toBeNull();
    expect(assistantConfigured()).toBe(false);

    setUp({ AI_PROVIDER: 'openai', GEMINI_API_KEY: 'test-gemini-key' });
    expect(assistantModel()).toBeNull();
    expect(assistantConfigured()).toBe(false);
  });
});
