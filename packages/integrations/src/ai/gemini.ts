// The assistant's connection to Google's Gemini API, through Google's own SDK. It answers to the
// same small interface as AnthropicModel in model.ts and reports failures as the same kinds of
// AiError, so nothing else in this folder needs to know which service is in use.
import { ApiError, FileState, GoogleGenAI, ThinkingLevel, type GenerateContentResponse, type GenerateContentResponseUsageMetadata, type Part, type ThinkingConfig } from '@google/genai';
import { AI_MESSAGES, AiError, type AiEffort, type AiInput, type AiModel, type AiRequest, type AiResponse, type AiUsage } from './model';

export interface GeminiSettings {
  apiKey: string;
  model: string;
  /** Only for tests and for a gateway in front of the API. */
  baseUrl?: string;
}

export interface GeminiOptions {
  /** In place of the global fetch, as AnthropicModel takes one. */
  fetch?: typeof fetch;
  /** How long one attempt may take, in milliseconds: with a person waiting, and otherwise. Tests shorten these. */
  timeouts?: { interactive: number; other: number };
  /** The pause before the one retry. Tests set it to 0. */
  retryDelayMs?: number;
  /** How often to ask whether an uploaded file is ready. */
  pollMs?: number;
}

/**
 * How long each attempt waits, and each part of an upload. A person who is waiting is given 90
 * seconds, as with Anthropic. Background work waits five minutes: Gemini 4 models always think
 * before they answer, and Google advises long client timeouts for them. A request the client
 * gives up on has still been processed and is billed, and the retry then pays for it again.
 */
const TIMEOUTS = { interactive: 90_000, other: 300_000 };

const GOOGLE_BASE_URL = 'https://generativelanguage.googleapis.com';

/** The SDK's own default. Named here so that GOOGLE_GENAI_API_VERSION in the environment cannot change it. */
const API_VERSION = 'v1';

/**
 * Thinking and the answer share this limit; thinking that uses it up leaves no answer. The
 * answers here are a few thousand tokens at most, so this is ample room for both at the levels
 * used here. It is the most any current model takes in one plain request (Gemini 4 Carbon takes
 * no more than this), and well under the 65,536 above which the service starts sending long
 * answers in parts.
 */
const MAX_OUTPUT_TOKENS = 32_768;

/**
 * Google gives two limits for files sent inside the request: 100 MB on its newer pages, "less
 * than 20MB, including prompts" on an older one. Requests are kept under the lower one. A PDF of
 * 20 MiB, which files.ts allows, is about 28 MB once encoded, so material that would make the
 * request larger goes through the Files API instead.
 */
const INLINE_LIMIT_BYTES = 20_000_000;

/** The models of this family take a level. Attachments are sorted at low, the rest is medium. */
const THINKING_LEVEL: Record<AiEffort, ThinkingLevel> = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };

/** Gemini 2.x models take a number of tokens instead, and reject a level. */
const THINKING_BUDGET: Record<AiEffort, number> = { low: 1_024, medium: 4_096, high: 8_192 };

/** How much the model may think: a level for Gemini 3 and later, a budget for Gemini 2.x. */
export function geminiThinking(model: string, effort: AiEffort): ThinkingConfig {
  return /^(models\/)?gemini-2\./.test(model) ? { thinkingBudget: THINKING_BUDGET[effort] } : { thinkingLevel: THINKING_LEVEL[effort] };
}

/**
 * Whether requests to this model turn off writing to Google's cache. As Google's pages read on
 * 16 December 2026: from 12 January 2027, cache writes on Gemini 4 models cost 1.25 times the
 * input price, and the answer does not say how much was written. Mode OFF stops the writes and
 * keeps reads from the cache. Earlier models have no charge for writes, and the pages do not say
 * that they take the field, so it is not sent to them.
 */
export function geminiCacheWritesOff(model: string): boolean {
  return /^(models\/)?gemini-4/.test(model);
}

/** Ways of stopping that mean the service or the model would not give this answer. */
const REFUSALS = new Set<string>([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
  'MODEL_ARMOR',
  'ESCALATION',
]);

/** The codes Google gives a request whose material it blocks before the model sees it. */
const BLOCKED_INPUT = new Set(['safety', 'prohibited_content', 'blocklist', 'jailbreak']);

type FileInput = Exclude<AiInput, { type: 'text' }>;

function mimeTypeOf(file: FileInput): string {
  return file.type === 'pdf' ? 'application/pdf' : file.mediaType;
}

/** About how large the request would be with every file inside it, in bytes. */
function inlineRequestBytes(request: AiRequest): number {
  let bytes = Buffer.byteLength(JSON.stringify([request.system, request.schema]));
  for (const input of request.content) bytes += input.type === 'text' ? Buffer.byteLength(JSON.stringify(input.text)) : Math.ceil(input.data.length / 3) * 4;
  // The field names and settings around them.
  return bytes + 2_000;
}

/** What one request used. Thinking is billed as output; there is no count of tokens written to a cache. */
function usageOf(usage: GenerateContentResponseUsageMetadata | undefined): AiUsage {
  const count = (value: number | undefined): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
  // The prompt's count includes the part read from the cache, which is billed at its own price.
  const cached = count(usage?.cachedContentTokenCount);
  return {
    inputTokens: Math.max(0, count(usage?.promptTokenCount) - cached) + count(usage?.toolUsePromptTokenCount),
    outputTokens: count(usage?.candidatesTokenCount) + count(usage?.thoughtsTokenCount),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

interface GoogleError {
  code?: number | string;
  message?: string;
  status?: string;
  details?: { reason?: string }[];
}

/** The error the service sent, from the SDK's message, which is the body of the response. */
function googleError(e: ApiError): GoogleError {
  try {
    const body: unknown = JSON.parse(e.message);
    const error = body && typeof body === 'object' && 'error' in body ? (body as { error: unknown }).error : null;
    return error && typeof error === 'object' ? (error as GoogleError) : {};
  } catch {
    return { message: e.message };
  }
}

function isTimeout(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
}

/** A failure that one more try may get past: the network, a timeout, a busy or broken service. */
function worthRetrying(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 408 || e.status === 429 || e.status === 499 || e.status >= 500;
  // fetch reports a refused, reset or unresolvable connection as a TypeError.
  return isTimeout(e) || e instanceof TypeError;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class GeminiModel implements AiModel {
  /** One client for each limit, as the parts of an upload go with the limit of the client and not of the request. */
  private readonly clients: { interactive: GoogleGenAI; other: GoogleGenAI };
  private readonly timeouts: { interactive: number; other: number };
  private readonly retryDelayMs: number;
  private readonly pollMs: number;

  constructor(
    private readonly settings: GeminiSettings,
    options: GeminiOptions = {},
  ) {
    this.timeouts = options.timeouts ?? TIMEOUTS;
    this.retryDelayMs = options.retryDelayMs ?? 1_000;
    this.pollMs = options.pollMs ?? 1_000;
    // Everything is passed in, so that nothing is taken from the environment by the SDK itself:
    // not the key, not the address, not the version, and not a switch to Google Cloud's own API.
    const client = (timeout: number) =>
      new GoogleGenAI({
        vertexai: false,
        apiKey: settings.apiKey,
        apiVersion: API_VERSION,
        httpOptions: {
          baseUrl: settings.baseUrl || GOOGLE_BASE_URL,
          // The parts of an upload take no limit of their own and get this one; the other requests set their own.
          timeout,
          ...(options.fetch ? { fetch: options.fetch } : {}),
        },
      });
    this.clients = { interactive: client(this.timeouts.interactive), other: client(this.timeouts.other) };
  }

  get name(): string {
    return this.settings.model;
  }

  async run(request: AiRequest): Promise<AiResponse> {
    const timeoutMs = request.interactive ? this.timeouts.interactive : this.timeouts.other;
    const client = request.interactive ? this.clients.interactive : this.clients.other;
    const files = request.content.filter((c): c is FileInput => c.type !== 'text');
    const texts = request.content.filter((c) => c.type === 'text');
    const uploaded: string[] = [];
    // Whether the files go through the Files API. What is not found then is most likely one of them, not the model.
    let upload = false;
    try {
      upload = files.length > 0 && inlineRequestBytes(request) >= INLINE_LIMIT_BYTES;
      const fileParts: Part[] = [];
      // No file name goes with a file: the name is its sender's to choose, and it reaches the model in the text, inside the fence.
      for (const file of files) fileParts.push(upload ? await this.upload(client, file, timeoutMs, uploaded) : { inlineData: { mimeType: mimeTypeOf(file), data: file.data.toString('base64') } });
      const response = await this.retryOnce(() =>
        client.models.generateContent({
          model: this.settings.model,
          // Files first, the instructions for them after: the same order as for Anthropic.
          contents: [{ role: 'user', parts: [...fileParts, ...texts.map((t) => ({ text: t.text }))] }],
          config: {
            systemInstruction: { parts: [{ text: request.system }] },
            responseMimeType: 'application/json',
            responseJsonSchema: request.schema,
            thinkingConfig: geminiThinking(this.settings.model, request.effort),
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            // Customers' material is not kept in the project's request logs in Google AI Studio.
            store: false,
            // One request, one answer: an answer that stops part-way is not continued with more requests.
            automaticContinuation: false,
            // The SDK has no field for cacheControl, which goes at the top level of the request; extraBody
            // puts it there, in this request only: uploads, checks on an uploaded file and deletions go without it.
            httpOptions: { timeout: timeoutMs, ...(geminiCacheWritesOff(this.settings.model) ? { extraBody: { cacheControl: { mode: 'OFF' } } } : {}) },
          },
        }),
      );
      return this.read(response);
    } catch (e) {
      throw this.translate(e, timeoutMs, upload);
    } finally {
      // The service removes uploaded files after 48 hours by itself; these do not wait that long.
      if (uploaded.length) await Promise.allSettled(uploaded.map((name) => client.files.delete({ name, config: { httpOptions: { timeout: 15_000 } } })));
    }
  }

  /** Puts one file on Google's side for this request, and says how the request is to refer to it. `client` is the one with the request's limit. */
  private async upload(client: GoogleGenAI, file: FileInput, timeoutMs: number, uploaded: string[]): Promise<Part> {
    const mimeType = mimeTypeOf(file);
    let stored = await this.retryOnce(() => client.files.upload({ file: new Blob([new Uint8Array(file.data)], { type: mimeType }), config: { mimeType, httpOptions: { timeout: timeoutMs } } }));
    const name = stored.name;
    if (!name) throw new AiError(AI_MESSAGES.unavailable, 'unavailable', 'The service did not name the uploaded file.');
    uploaded.push(name);
    // A PDF or a picture is usually ready at once. Should one still be processed, wait for it, but not longer than for an answer.
    const giveUpAt = Date.now() + timeoutMs;
    while (stored.state === FileState.PROCESSING) {
      if (Date.now() >= giveUpAt) throw new AiError(AI_MESSAGES.unavailable, 'unavailable', 'An uploaded file was still being processed when the time ran out.');
      await pause(this.pollMs);
      stored = await client.files.get({ name, config: { httpOptions: { timeout: 30_000 } } });
    }
    if (stored.state === FileState.FAILED) throw new AiError(AI_MESSAGES.rejected, 'rejected', `The service could not process an uploaded file${stored.error?.message ? `: ${stored.error.message}` : '.'}`);
    if (!stored.uri) throw new AiError(AI_MESSAGES.unavailable, 'unavailable', 'The service did not say where the uploaded file is.');
    return { fileData: { fileUri: stored.uri, mimeType: stored.mimeType || mimeType } };
  }

  /** One more try on a hiccup, then the caller hears about it: a person is waiting, or the next round will come back to it. */
  private async retryOnce<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (e) {
      if (!worthRetrying(e)) throw e;
      await pause(this.retryDelayMs);
      return call();
    }
  }

  private read(response: GenerateContentResponse): AiResponse {
    const model = response.modelVersion?.replace(/^models\//, '') || this.settings.model;
    const usage = usageOf(response.usageMetadata);
    const blocked = response.promptFeedback?.blockReason;
    if (blocked) throw new AiError(AI_MESSAGES.refused, 'refused', `The request was blocked (${blocked}).`, usage, model);
    const candidate = response.candidates?.[0];
    if (!candidate) throw new AiError(AI_MESSAGES.unreadable, 'unreadable', 'The answer had nothing in it.', usage, model);
    const reason: string | undefined = candidate.finishReason;
    // Only an answer the model finished by itself is read. The service always says why it stopped;
    // should a gateway in front of it leave the reason out, the answer is judged by whether it can be read.
    if (reason && reason !== 'STOP') {
      if (REFUSALS.has(reason)) throw new AiError(AI_MESSAGES.refused, 'refused', `Declined (${reason})`, usage, model);
      if (reason === 'MAX_TOKENS') throw new AiError(AI_MESSAGES.unreadable, 'unreadable', 'The answer was cut off at the length limit.', usage, model);
      // The account is held back under Google's Prohibited Use Policy: nothing works until someone sorts it out with Google.
      if (reason === 'PUP_LIMITED_DISABLED') throw new AiError(AI_MESSAGES.setup, 'setup', 'The account is limited or disabled under Google’s Prohibited Use Policy.', usage, model);
      // The material is in a language the model does not work in. Trying again would end the same way.
      if (reason === 'LANGUAGE') throw new AiError(AI_MESSAGES.rejected, 'rejected', 'The material is in a language the model does not support.', usage, model);
      throw new AiError(AI_MESSAGES.unreadable, 'unreadable', `The answer stopped for a reason that was not expected here: ${reason}.`, usage, model);
    }
    // Only the answer: the model's own thinking, should any come back, is not part of it.
    const text = (candidate.content?.parts ?? []).map((part) => (part.thought || typeof part.text !== 'string' ? '' : part.text)).join('');
    let output: unknown;
    try {
      output = JSON.parse(text);
    } catch {
      throw new AiError(AI_MESSAGES.unreadable, 'unreadable', `The answer is not JSON: ${text.slice(0, 200)}`, usage, model);
    }
    return { output, usage, model };
  }

  /** What went wrong, in the kinds the rest of the assistant knows. The detail never carries the key. */
  private translate(e: unknown, timeoutMs: number, upload: boolean): AiError {
    const error = e instanceof AiError ? e : this.classify(e, timeoutMs, upload);
    // classify() takes the key out of what the service said before cutting it short; this covers the rest of the detail.
    const detail = this.withoutKey(error.detail);
    return detail === error.detail ? error : new AiError(error.message, error.failure, detail, error.usage, error.servedBy);
  }

  /** The text with the key taken out. Done before anything is cut short, so that no part of the key is left at the cut. */
  private withoutKey(text: string): string {
    const key = this.settings.apiKey;
    return key ? text.split(key).join('[key]') : text;
  }

  /** `upload`: the request's files went through the Files API. */
  private classify(e: unknown, timeoutMs: number, upload: boolean): AiError {
    if (e instanceof ApiError) {
      const error = googleError(e);
      const message = this.withoutKey(String(error.message ?? '')).slice(0, 500);
      const reasons = (error.details ?? []).map((d) => d?.reason).filter((r): r is string => typeof r === 'string');
      const status = e.status;
      const detail = `${status}${error.status ? ` ${error.status}` : ''}${reasons.length ? ` (${reasons.join(', ')})` : ''}: ${message || 'no message'}`;
      // A wrong key gets 400, not 401, from this service. FAILED_PRECONDITION: the server's country is not served, or gets no free tier and the project has no billing.
      if (status === 400 && (reasons.includes('API_KEY_INVALID') || error.status === 'FAILED_PRECONDITION')) return new AiError(AI_MESSAGES.setup, 'setup', detail);
      if (status === 400 && ((typeof error.code === 'string' && BLOCKED_INPUT.has(error.code.toLowerCase())) || /^input blocked/i.test(message))) return new AiError(AI_MESSAGES.refused, 'refused', detail);
      // 402: the prepaid balance is used up. 403: a key that is wrong, blocked or reported as leaked, a project Google wants verified, or a billing problem.
      if (status === 401 || status === 402 || status === 403) return new AiError(AI_MESSAGES.setup, 'setup', detail);
      if (status === 404) {
        // What was not found is named in the message. A model this key cannot use is for someone to put right. A file uploaded
        // for this request that went missing on Google's side is not: the key works, and the next try uploads the file again.
        if (upload && !/\bmodels?\b/i.test(message)) return new AiError(AI_MESSAGES.unavailable, 'unavailable', `A file uploaded for this request was not found: ${detail}`);
        return new AiError(AI_MESSAGES.setup, 'setup', `The model is not available to this key: ${detail}`);
      }
      if (status === 408 || status === 429 || status === 499 || status >= 500) return new AiError(AI_MESSAGES.unavailable, 'unavailable', detail);
      return new AiError(AI_MESSAGES.rejected, 'rejected', detail);
    }
    if (isTimeout(e)) {
      const seconds = Math.ceil(timeoutMs / 1000);
      return new AiError(AI_MESSAGES.unavailable, 'unavailable', `No answer within ${seconds} second${seconds === 1 ? '' : 's'}.`);
    }
    if (e instanceof TypeError) {
      const cause = (e as { cause?: unknown }).cause;
      const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : '';
      return new AiError(AI_MESSAGES.unavailable, 'unavailable', `The service could not be reached${code ? ` (${code})` : ''}.`);
    }
    return new AiError(AI_MESSAGES.unavailable, 'unavailable', this.withoutKey(e instanceof Error ? e.message : String(e)).slice(0, 500));
  }
}
