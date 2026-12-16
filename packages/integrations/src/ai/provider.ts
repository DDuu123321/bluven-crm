// Which service the assistant uses, by the server's settings: Google's Gemini API or Anthropic's API.
import { getConfig } from '@bluven/core';
import { GeminiModel } from './gemini';
import { AnthropicModel, type AiModel } from './model';

let cached: { key: string; model: AiModel } | null = null;

/** The model this server is set up to use, or null while the assistant is switched off. */
export function assistantModel(): AiModel | null {
  const { ai } = getConfig();
  if (!ai.provider || !ai.apiKey) return null;
  const key = `${ai.provider}|${ai.model}|${ai.baseUrl}|${ai.apiKey}`;
  if (cached?.key !== key) {
    const settings = { apiKey: ai.apiKey, model: ai.model, baseUrl: ai.baseUrl || undefined };
    cached = { key, model: ai.provider === 'gemini' ? new GeminiModel(settings) : new AnthropicModel(settings) };
  }
  return cached.model;
}

/** Whether the assistant is set up at all. */
export function assistantConfigured(): boolean {
  const { ai } = getConfig();
  return !!ai.provider && !!ai.apiKey;
}
