// GeminiModel against a stand-in for Google's Gemini API on this machine: the same paths, headers
// and JSON as the real service, with the answers set by each test.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_MESSAGES, AiError, BILL_SCHEMA, BRIEF_SCHEMA, GeminiModel, QUOTE_SCHEMA, REPLY_SCHEMA, SUMMARY_SCHEMA, attachmentSchema, estimateCostUsd, geminiCacheWritesOff, geminiThinking, type AiRequest } from '../src';

/** Obviously not a real key. */
const KEY = 'test-gemini-key-0000';
const MODEL = 'gemini-4-hydrogen';

interface Seen {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

type Reply = { status?: number; json?: unknown; text?: string; contentType?: string } | 'hang' | 'drop';

interface StoredFile {
  name: string;
  mimeType: string;
  bytes: Buffer;
  declaredSize: number;
  state: 'PROCESSING' | 'ACTIVE' | 'FAILED';
  /** How many more times a look at the file finds it still being processed. */
  processingLooks: number;
  finalized: boolean;
}

const stand = {
  url: '',
  seen: [] as Seen[],
  /** Answers to generateContent, one per request; the last one is repeated. */
  answers: [] as Reply[],
  /** Answers to the first requests that start an upload, before uploads go through. */
  uploadFailures: [] as Reply[],
  /** The state a new upload is in, and how many looks it stays in PROCESSING. */
  uploadState: 'ACTIVE' as StoredFile['state'],
  processingLooks: 0,
  /** A look at an uploaded file finds it gone, as if the service had lost it. */
  lost: false,
  /** The parts of an upload go unanswered, as if the service had stalled. */
  hangParts: false,
  files: new Map<string, StoredFile>(),
  deleted: [] as string[],
  hanging: [] as http.ServerResponse[],
};

const generateCalls = () => stand.seen.filter((s) => s.path.endsWith(':generateContent'));
const lastGenerate = () => JSON.parse(generateCalls().at(-1)!.body.toString()) as Record<string, unknown>;

function answerWith(res: http.ServerResponse, reply: Reply): void {
  if (reply === 'hang') {
    stand.hanging.push(res);
    return;
  }
  if (reply === 'drop') {
    res.socket?.destroy();
    return;
  }
  res.writeHead(reply.status ?? 200, { 'content-type': reply.contentType ?? 'application/json' });
  res.end(reply.text ?? JSON.stringify(reply.json ?? {}));
}

function fileJson(file: StoredFile): Record<string, unknown> {
  return { name: file.name, mimeType: file.mimeType, sizeBytes: String(file.bytes.length), uri: `${stand.url}/v1/${file.name}`, state: file.state, ...(file.state === 'FAILED' ? { error: { code: 3, message: 'The document could not be read.' } } : {}) };
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const url = new URL(req.url ?? '/', stand.url);
  const seen: Seen = { method: req.method ?? '', path: url.pathname, query: url.searchParams, headers: req.headers, body: Buffer.concat(chunks) };
  stand.seen.push(seen);

  if (req.method === 'POST' && /^\/v1\/models\/[^/]+:generateContent$/.test(url.pathname)) {
    const reply = stand.answers[generateCalls().length - 1] ?? stand.answers.at(-1) ?? { json: {} };
    return answerWith(res, reply);
  }
  // Starting an upload: the service answers with the address the file goes to.
  if (req.method === 'POST' && url.pathname === '/upload/v1/files' && !url.searchParams.has('upload_id')) {
    const failure = stand.uploadFailures.shift();
    if (failure) return answerWith(res, failure);
    const id = `file-${stand.files.size + 1}`;
    stand.files.set(id, { name: `files/${id}`, mimeType: String(req.headers['x-goog-upload-header-content-type']), declaredSize: Number(req.headers['x-goog-upload-header-content-length']), bytes: Buffer.alloc(0), state: stand.uploadState, processingLooks: stand.processingLooks, finalized: false });
    res.writeHead(200, { 'content-type': 'application/json', 'x-goog-upload-url': `${stand.url}/upload/v1/files?upload_id=${id}&upload_protocol=resumable`, 'x-goog-upload-status': 'active' });
    return void res.end('{}');
  }
  // The file itself, in parts of up to 8 MiB; the last part finishes the upload.
  if (req.method === 'POST' && url.pathname === '/upload/v1/files') {
    if (stand.hangParts) return answerWith(res, 'hang');
    const file = stand.files.get(url.searchParams.get('upload_id') ?? '');
    if (!file || Number(req.headers['x-goog-upload-offset']) !== file.bytes.length) return answerWith(res, { status: 400, json: { error: { code: 400, message: 'bad upload', status: 'INVALID_ARGUMENT' } } });
    file.bytes = Buffer.concat([file.bytes, seen.body]);
    const finalize = String(req.headers['x-goog-upload-command']).includes('finalize');
    file.finalized = finalize;
    res.writeHead(200, { 'content-type': 'application/json', 'x-goog-upload-status': finalize ? 'final' : 'active' });
    return void res.end(finalize ? JSON.stringify({ file: fileJson(file) }) : '{}');
  }
  const fileId = /^\/v1\/files\/([^/]+)$/.exec(url.pathname)?.[1];
  const file = fileId ? stand.files.get(fileId) : undefined;
  if (req.method === 'GET' && file) {
    if (stand.lost) return answerWith(res, { status: 404, json: { error: { code: 404, message: `File ${file.name} not found.`, status: 'NOT_FOUND' } } });
    if (file.state === 'PROCESSING' && file.processingLooks-- <= 0) file.state = 'ACTIVE';
    return answerWith(res, { json: fileJson(file) });
  }
  if (req.method === 'DELETE' && fileId) {
    stand.deleted.push(`files/${fileId}`);
    return answerWith(res, { json: {} });
  }
  return answerWith(res, { status: 404, json: { error: { code: 404, message: `Not found: ${url.pathname}`, status: 'NOT_FOUND' } } });
}

let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    handle(req, res).catch((e: unknown) => answerWith(res, { status: 500, json: { error: { code: 500, message: String(e), status: 'INTERNAL' } } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const res of stand.hanging) res.destroy();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  for (const res of stand.hanging) res.destroy();
  Object.assign(stand, { seen: [], answers: [], uploadFailures: [], uploadState: 'ACTIVE', processingLooks: 0, lost: false, hangParts: false, files: new Map(), deleted: [], hanging: [] });
});

const gemini = (model = MODEL, options: ConstructorParameters<typeof GeminiModel>[1] = {}) => new GeminiModel({ apiKey: KEY, model, baseUrl: stand.url }, { retryDelayMs: 0, pollMs: 5, ...options });

const answer = (text: string, over: Record<string, unknown> = {}, candidate: Record<string, unknown> = {}): Reply => ({
  json: {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0, ...candidate }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 80, thoughtsTokenCount: 0, totalTokenCount: 1280 },
    modelVersion: MODEL,
    responseId: 'resp-1',
    ...over,
  },
});

const googleError = (status: number, googleStatus: string, message: string, extra: Record<string, unknown> = {}): Reply => ({ status, json: { error: { code: status, message, status: googleStatus, ...extra } } });

/** What the service answers to a wrong key: 400, not 401, with the reason given apart. */
const badKey = googleError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', {
  details: [
    { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com', metadata: { service: 'generativelanguage.googleapis.com' } },
    { '@type': 'type.googleapis.com/google.rpc.LocalizedMessage', locale: 'en-US', message: 'API key not valid. Please pass a valid API key.' },
  ],
});

const pdfBytes = Buffer.from('%PDF-1.4 a bill');
const request: AiRequest = {
  system: 'You sort the files',
  content: [{ type: 'text', text: 'File name: <<<bill.pdf>>>' }, { type: 'pdf', data: pdfBytes }],
  schema: { type: 'object', properties: { folder: { type: 'string' } }, required: ['folder'], additionalProperties: false },
  effort: 'low',
  interactive: true,
};

/** Every failure a test has seen, to check at the end that none of them carries the key. */
const failures: unknown[] = [];
async function failureOf(promise: Promise<unknown>): Promise<AiError> {
  const e = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  failures.push(e);
  expect(e).toBeInstanceOf(AiError);
  return e as AiError;
}

describe('the request to Gemini', () => {
  it('sends the instructions apart, the file before the text, the schema for the answer and the thinking level, and reads the answer and what it used', async () => {
    stand.answers = [answer('{"folder":"electricity_bill"}')];
    const response = await gemini().run(request);
    expect(response).toEqual({ output: { folder: 'electricity_bill' }, usage: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0 }, model: MODEL });

    expect(stand.seen).toHaveLength(1);
    const call = stand.seen[0]!;
    expect(call.method).toBe('POST');
    expect(call.path).toBe(`/v1/models/${MODEL}:generateContent`);
    // The key goes in a header, never in the address.
    expect(call.headers['x-goog-api-key']).toBe(KEY);
    expect([...call.query.keys()]).toEqual([]);
    // A person is waiting: the service is told to give up after 90 seconds, as the client does.
    expect(call.headers['x-server-timeout']).toBe('90');

    const body = lastGenerate();
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'You sort the files' }] });
    expect(body.contents).toEqual([{ role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: pdfBytes.toString('base64') } }, { text: 'File name: <<<bill.pdf>>>' }] }]);
    // Exactly these: no sampling settings, no safety settings, no tools.
    expect(body.generationConfig).toEqual({ responseMimeType: 'application/json', responseJsonSchema: request.schema, thinkingConfig: { thinkingLevel: 'LOW' }, maxOutputTokens: 32_768 });
    // Customers' material is kept out of the project's request logs.
    expect(body.store).toBe(false);
    // A Gemini 4 model writes nothing to the cache, which would be charged: the setting is at the top level of the request, not among the settings for the answer.
    expect(body.cacheControl).toEqual({ mode: 'OFF' });
    expect(body.generationConfig).not.toHaveProperty('cacheControl');
    expect(Object.keys(body).sort()).toEqual(['cacheControl', 'contents', 'generationConfig', 'store', 'systemInstruction']);
  });

  it('turns cache writes off for the Gemini 4 models only, whose writes are charged', async () => {
    expect(['gemini-4-hydrogen', 'models/gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite'].filter((m) => geminiCacheWritesOff(m))).toEqual(['gemini-4-hydrogen', 'models/gemini-4-hydrogen', 'gemini-4-carbon']);

    stand.answers = [answer('{"ok":true}', { modelVersion: 'gemini-4-hydrogen' })];
    await gemini('models/gemini-4-hydrogen').run(request);
    expect(lastGenerate().cacheControl).toEqual({ mode: 'OFF' });

    // An earlier model has no charge for writes and may not know the field: it is not sent.
    for (const model of ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite']) {
      stand.seen = [];
      stand.answers = [answer('{"ok":true}', { modelVersion: model })];
      await gemini(model).run(request);
      const body = lastGenerate();
      expect(body).not.toHaveProperty('cacheControl');
      expect(body.generationConfig).not.toHaveProperty('cacheControl');
      expect(Object.keys(body).sort()).toEqual(['contents', 'generationConfig', 'store', 'systemInstruction']);
    }
  });

  it('puts every file before every text, in their own order, pictures as their type, and never sends a file name with a file', async () => {
    stand.answers = [answer('{"ok":true}')];
    const jpeg = Buffer.from('jpeg bytes');
    await gemini().run({ ...request, content: [{ type: 'text', text: 'first' }, { type: 'image', mediaType: 'image/jpeg', data: jpeg }, { type: 'text', text: 'second' }, { type: 'pdf', data: pdfBytes }], effort: 'medium', interactive: false });
    const body = lastGenerate();
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } }, { inlineData: { mimeType: 'application/pdf', data: pdfBytes.toString('base64') } }, { text: 'first' }, { text: 'second' }] },
    ]);
    expect(JSON.stringify(body.contents)).not.toMatch(/displayName|fileName|bill\.pdf/);
    expect(body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'MEDIUM' } });
    // Nobody is waiting: five minutes, as a Gemini 4 model thinks before it answers and a request cut short is billed all the same.
    expect(generateCalls()[0]!.headers['x-server-timeout']).toBe('300');
  });

  it('sends the schema each task asks with as it is: every keyword in it is one Gemini supports', () => {
    const supported = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf', 'format', 'description', 'title', 'minimum', 'maximum', 'minItems', 'maxItems', 'oneOf', 'prefixItems', '$ref', '$defs', '$id', '$anchor', 'propertyOrdering']);
    const keywords = new Set<string>();
    const walk = (schema: unknown): void => {
      if (Array.isArray(schema)) return schema.forEach(walk);
      if (!schema || typeof schema !== 'object') return;
      for (const [key, value] of Object.entries(schema)) {
        keywords.add(key);
        if (key === 'properties') Object.values(value as object).forEach(walk);
        else if (key !== 'enum' && key !== 'required') walk(value);
      }
    };
    for (const schema of [SUMMARY_SCHEMA, BILL_SCHEMA, QUOTE_SCHEMA, attachmentSchema(['electricity_bill', 'none']), REPLY_SCHEMA, BRIEF_SCHEMA]) walk(schema);
    expect([...keywords].filter((k) => !supported.has(k))).toEqual([]);
    // Gemini ignores anyOf next to a type of its own; the schemas never put one there.
    const anyOfWithType: unknown[] = [];
    const find = (schema: unknown): void => {
      if (Array.isArray(schema)) return schema.forEach(find);
      if (!schema || typeof schema !== 'object') return;
      if ('anyOf' in schema && 'type' in schema) anyOfWithType.push(schema);
      Object.values(schema).forEach(find);
    };
    for (const schema of [SUMMARY_SCHEMA, BILL_SCHEMA, QUOTE_SCHEMA, attachmentSchema(['x']), REPLY_SCHEMA, BRIEF_SCHEMA]) find(schema);
    expect(anyOfWithType).toEqual([]);
  });

  it('sets the thinking by the model family: a level from Gemini 3 on, a budget in tokens for Gemini 2.x', async () => {
    expect(geminiThinking('gemini-4-hydrogen', 'low')).toEqual({ thinkingLevel: 'LOW' });
    expect(geminiThinking('gemini-3.5-flash-lite', 'medium')).toEqual({ thinkingLevel: 'MEDIUM' });
    expect(geminiThinking('gemini-4-carbon', 'high')).toEqual({ thinkingLevel: 'HIGH' });
    expect(geminiThinking('gemini-2.5-flash-lite', 'low')).toEqual({ thinkingBudget: 1024 });
    expect(geminiThinking('models/gemini-2.5-flash-lite', 'high')).toEqual({ thinkingBudget: 8192 });

    stand.answers = [answer('{"ok":true}', { modelVersion: 'gemini-2.5-flash-lite' })];
    await gemini('gemini-2.5-flash-lite').run({ ...request, effort: 'medium' });
    expect(generateCalls()[0]!.path).toBe('/v1/models/gemini-2.5-flash-lite:generateContent');
    expect(lastGenerate().generationConfig).toMatchObject({ thinkingConfig: { thinkingBudget: 4096 } });
    expect((lastGenerate().generationConfig as Record<string, unknown>).thinkingConfig).not.toHaveProperty('thinkingLevel');
  });
});

describe('reading what Gemini answers', () => {
  it('counts the cached part of the prompt apart, and thinking as output; nothing is written to a cache', async () => {
    stand.answers = [answer('{"ok":true}', { usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 4096, candidatesTokenCount: 300, thoughtsTokenCount: 700, totalTokenCount: 6000 } })];
    const response = await gemini().run(request);
    expect(response.usage).toEqual({ inputTokens: 904, outputTokens: 1000, cacheReadTokens: 4096, cacheWriteTokens: 0 });
    // Priced from there as Google bills it: new input, input from the cache, and answer and thinking at the output price.
    expect(estimateCostUsd(response.model, response.usage)).toBeCloseTo((904 * 1.5 + 4096 * 0.075 + 1000 * 7.5) / 1e6, 12);

    // Counts that are missing are none.
    stand.seen = [];
    stand.answers = [answer('{"ok":true}', { usageMetadata: undefined })];
    expect((await gemini().run(request)).usage).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it('names the model version that answered, or else the model asked for', async () => {
    stand.answers = [answer('{"ok":true}', { modelVersion: 'models/gemini-3.5-flash-lite' })];
    expect((await gemini().run(request)).model).toBe('gemini-3.5-flash-lite');
    stand.seen = [];
    stand.answers = [answer('{"ok":true}', { modelVersion: undefined })];
    expect((await gemini().run(request)).model).toBe(MODEL);
  });

  it('reads the text of the answer only, never the model’s thoughts', async () => {
    stand.answers = [answer('', {}, { content: { role: 'model', parts: [{ text: 'Let me think: {"folder":"wrong"}', thought: true }, { text: '{"folder":' }, { thoughtSignature: 'c2ln' }, { text: '"electricity_bill"}' }] } })];
    expect((await gemini().run(request)).output).toEqual({ folder: 'electricity_bill' });
  });

  it('reads an answer whose reason for stopping a gateway left out, by whether it can be read', async () => {
    stand.answers = [answer('{"ok":true}', {}, { finishReason: undefined })];
    expect((await gemini().run(request)).output).toEqual({ ok: true });
  });

  it('takes a blocked request, or an answer stopped for safety or for repeating its sources, as declined', async () => {
    for (const blockReason of ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'OTHER', 'JAILBREAK']) {
      stand.seen = [];
      stand.answers = [{ json: { promptFeedback: { blockReason }, usageMetadata: { promptTokenCount: 900, totalTokenCount: 900 }, modelVersion: MODEL } }];
      const e = await failureOf(gemini().run(request));
      expect(e).toMatchObject({ failure: 'refused', retryable: false, message: AI_MESSAGES.refused, detail: `The request was blocked (${blockReason}).`, usage: { inputTokens: 900 }, servedBy: MODEL });
      expect(generateCalls()).toHaveLength(1);
    }
    for (const finishReason of ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION', 'MODEL_ARMOR', 'ESCALATION']) {
      stand.seen = [];
      stand.answers = [answer('{"folder":"elec', {}, { finishReason })];
      const e = await failureOf(gemini().run(request));
      expect(e).toMatchObject({ failure: 'refused', detail: `Declined (${finishReason})`, usage: { inputTokens: 1200, outputTokens: 80 }, servedBy: MODEL });
      expect(generateCalls()).toHaveLength(1);
    }
  });

  it('takes an answer cut off at the length limit, or stopped any other way, as not usable, and says why', async () => {
    stand.answers = [answer('{"folder":"elec', {}, { finishReason: 'MAX_TOKENS' })];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unreadable', retryable: true, detail: 'The answer was cut off at the length limit.', usage: { outputTokens: 80 } });
    // What was written so far may well be valid JSON; it is still not the answer.
    for (const finishReason of ['OTHER', 'MALFORMED_RESPONSE', 'CONTINUATION', 'FINISH_REASON_UNSPECIFIED', 'UNEXPECTED_TOOL_CALL', 'MALFORMED_FUNCTION_CALL', 'TOO_MANY_TOOL_CALLS', 'MISSING_THOUGHT_SIGNATURE', 'IMAGE_OTHER', 'NO_IMAGE', 'SOMETHING_NEW']) {
      stand.seen = [];
      stand.answers = [answer('{"folder":"electricity_bill"}', {}, { finishReason })];
      expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unreadable', detail: `The answer stopped for a reason that was not expected here: ${finishReason}.` });
    }
  });

  it('takes a held-back account as a setup problem and an unsupported language as material it cannot work with', async () => {
    stand.answers = [answer('', {}, { finishReason: 'PUP_LIMITED_DISABLED' })];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'setup', message: AI_MESSAGES.setup, detail: expect.stringContaining('Prohibited Use Policy') });
    stand.seen = [];
    stand.answers = [answer('', {}, { finishReason: 'LANGUAGE' })];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'rejected', retryable: false });
  });

  it('takes prose, an empty answer or no answer at all as not usable', async () => {
    stand.answers = [answer('Sure! Here is the answer.')];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unreadable', detail: 'The answer is not JSON: Sure! Here is the answer.' });
    stand.seen = [];
    stand.answers = [answer('', {}, { content: { role: 'model', parts: [] } })];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unreadable' });
    stand.seen = [];
    stand.answers = [{ json: { candidates: [], usageMetadata: { promptTokenCount: 10 } } }];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unreadable', detail: 'The answer had nothing in it.' });
  });
});

describe('what goes wrong on the way', () => {
  it('takes a wrong, leaked or blocked key, a country that is not served or has no free tier for a project without billing, a used-up balance and an unknown model as setup problems, asked once', async () => {
    const cases: [Reply, string][] = [
      [badKey, '400 INVALID_ARGUMENT (API_KEY_INVALID): API key not valid. Please pass a valid API key.'],
      [googleError(400, 'FAILED_PRECONDITION', 'User location is not supported for the API use.'), 'FAILED_PRECONDITION'],
      [googleError(400, 'FAILED_PRECONDITION', 'Gemini API free tier is not available in your country. Please enable billing on your project in Google AI Studio.'), 'free tier is not available'],
      [googleError(401, 'UNAUTHENTICATED', 'Request is missing a valid API key.'), 'UNAUTHENTICATED'],
      [googleError(402, 'RESOURCE_EXHAUSTED', 'Your prepayment credits are depleted.'), 'prepayment'],
      [googleError(403, 'PERMISSION_DENIED', 'Your API key was reported as leaked. Please use another API key.'), 'reported as leaked'],
      [googleError(404, 'NOT_FOUND', 'models/claude-opus-5-5 is not found for API version v1.'), 'The model is not available to this key'],
    ];
    for (const [reply, detail] of cases) {
      stand.seen = [];
      stand.answers = [reply];
      expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'setup', message: AI_MESSAGES.setup, retryable: false, detail: expect.stringContaining(detail) });
      expect(generateCalls()).toHaveLength(1);
    }
  });

  it('tries a busy, broken or unreachable service once more, then says it could not be reached', async () => {
    for (const reply of [googleError(429, 'RESOURCE_EXHAUSTED', 'Resource has been exhausted (e.g. check quota).'), googleError(500, 'INTERNAL', 'An internal error has occurred.'), googleError(503, 'UNAVAILABLE', 'The model is overloaded.'), googleError(504, 'DEADLINE_EXCEEDED', 'Deadline exceeded.'), googleError(408, 'DEADLINE_EXCEEDED', 'Request timeout.'), googleError(499, 'CANCELLED', 'The operation was cancelled.')]) {
      stand.seen = [];
      stand.answers = [reply];
      expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unavailable', retryable: true, message: AI_MESSAGES.unavailable });
      expect(generateCalls()).toHaveLength(2);
    }
    // A proxy on the way that answers with a page of its own.
    stand.seen = [];
    stand.answers = [{ status: 502, text: '<html>Bad Gateway</html>', contentType: 'text/html' }];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unavailable', detail: expect.stringContaining('Bad Gateway') });
    // A dropped connection.
    stand.seen = [];
    stand.answers = ['drop'];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'unavailable', message: AI_MESSAGES.unavailable, detail: expect.stringContaining('could not be reached') });
    expect(generateCalls()).toHaveLength(2);
  });

  it('carries on when the second try works', async () => {
    stand.answers = [googleError(503, 'UNAVAILABLE', 'The model is overloaded.'), answer('{"ok":true}')];
    expect((await gemini().run(request)).output).toEqual({ ok: true });
    expect(generateCalls()).toHaveLength(2);
    stand.seen = [];
    stand.answers = ['drop', answer('{"ok":true}')];
    expect((await gemini().run(request)).output).toEqual({ ok: true });
  });

  it('gives up on an answer that takes too long, after one more try', async () => {
    stand.answers = ['hang'];
    const e = await failureOf(gemini(MODEL, { timeouts: { interactive: 300, other: 600 } }).run(request));
    expect(e).toMatchObject({ failure: 'unavailable', message: AI_MESSAGES.unavailable, detail: 'No answer within 1 second.' });
    expect(generateCalls()).toHaveLength(2);
  });

  it('takes a request the service will not take as rejected, and material blocked on the way in as declined', async () => {
    for (const reply of [googleError(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.'), googleError(409, 'ABORTED', 'Conflict.'), googleError(413, 'INVALID_ARGUMENT', 'Request payload size exceeds the limit.')]) {
      stand.seen = [];
      stand.answers = [reply];
      expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'rejected', retryable: false, message: AI_MESSAGES.rejected });
      expect(generateCalls()).toHaveLength(1);
    }
    for (const reply of [{ status: 400, json: { error: { code: 'safety', message: 'Input blocked: the request was blocked by the safety filters.' } } }, googleError(400, 'INVALID_ARGUMENT', 'Input blocked: prohibited content.')]) {
      stand.seen = [];
      stand.answers = [reply];
      expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'refused', message: AI_MESSAGES.refused });
      expect(generateCalls()).toHaveLength(1);
    }
  });

  it('never repeats the key, even when a gateway on the way puts it in its message', async () => {
    stand.answers = [googleError(400, 'INVALID_ARGUMENT', `The key ${KEY} is not allowed through this gateway.`)];
    const e = await failureOf(gemini().run(request));
    expect(e.detail).toContain('The key [key] is not allowed');
    expect(e.detail).not.toContain(KEY);
  });

  it('takes the key out before a long message is cut short, so that no piece of it is left at the cut', async () => {
    // The key starts a few characters before the 500th. Cut first, its beginning would stay behind.
    stand.answers = [googleError(400, 'INVALID_ARGUMENT', `${'x'.repeat(490)} key=${KEY} and more`)];
    const e = await failureOf(gemini().run(request));
    expect(e.detail).toBe(`400 INVALID_ARGUMENT: ${'x'.repeat(490)} key=[key]`);
    expect(e.detail).not.toContain(KEY.slice(0, 4));
    // The same for a failure on the way that is not an answer from the service.
    const failing = gemini(MODEL, {
      fetch: async () => {
        throw new Error(`${'y'.repeat(495)}${KEY}`);
      },
    });
    const other = await failureOf(failing.run(request));
    expect(other).toMatchObject({ failure: 'unavailable', detail: `${'y'.repeat(495)}[key]` });
    expect(other.detail).not.toContain(KEY.slice(0, 4));
  });
});

describe('material too large to send inside the request', () => {
  // 15.1 MB is a little over 20 MB once encoded for the request.
  const large = Buffer.alloc(15_100_000, 7);
  const big: AiRequest = { ...request, content: [{ type: 'text', text: 'File name: <<<quote.pdf>>>' }, { type: 'pdf', data: large }], interactive: false };

  it('goes through the Files API: uploaded without a name, referred to in the request, and deleted afterwards', async () => {
    stand.answers = [answer('{"ok":true}')];
    expect((await gemini().run(big)).output).toEqual({ ok: true });

    const [start, ...parts] = stand.seen.filter((s) => s.path === '/upload/v1/files');
    expect(start!.headers['x-goog-upload-protocol']).toBe('resumable');
    expect(start!.headers['x-goog-upload-command']).toBe('start');
    expect(start!.headers['x-goog-upload-header-content-length']).toBe(String(large.length));
    expect(start!.headers['x-goog-upload-header-content-type']).toBe('application/pdf');
    expect(start!.headers['x-goog-api-key']).toBe(KEY);
    // No name of the file goes to the service.
    expect(start!.headers).not.toHaveProperty('x-goog-upload-file-name');
    expect(JSON.parse(start!.body.toString())).toEqual({ file: { mimeType: 'application/pdf', sizeBytes: String(large.length) } });
    // In parts of 8 MiB, the last one closing the upload.
    expect(parts.map((p) => [p.headers['x-goog-upload-command'], p.headers['x-goog-upload-offset']])).toEqual([
      ['upload', '0'],
      ['upload, finalize', String(8 * 1024 * 1024)],
    ]);
    // Nobody is waiting: the start and each part are given five minutes, as the request for the answer is.
    expect([start!, ...parts].map((s) => s.headers['x-server-timeout'])).toEqual(['300', '300', '300']);
    expect(stand.files.get('file-1')!.bytes.equals(large)).toBe(true);

    expect(lastGenerate().contents).toEqual([{ role: 'user', parts: [{ fileData: { fileUri: `${stand.url}/v1/files/file-1`, mimeType: 'application/pdf' } }, { text: 'File name: <<<quote.pdf>>>' }] }]);
    expect(JSON.stringify(lastGenerate())).not.toContain('inlineData');
    expect(stand.deleted).toEqual(['files/file-1']);
    // The deletion came after the answer.
    expect(stand.seen.at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/files/file-1' });
    // Only the request for the answer turns cache writes off; the upload and the deletion go without it.
    expect(lastGenerate().cacheControl).toEqual({ mode: 'OFF' });
    expect(stand.seen.filter((s) => !s.path.endsWith(':generateContent') && s.body.includes('cacheControl')).map((s) => s.path)).toEqual([]);
  });

  it('gives each part of an upload the time of the request it is for', async () => {
    stand.answers = [answer('{"ok":true}')];
    await gemini().run({ ...big, interactive: true });
    // A person is waiting: the start, both parts and the request for the answer are each given 90 seconds.
    expect(stand.seen.filter((s) => s.path === '/upload/v1/files').map((s) => s.headers['x-server-timeout'])).toEqual(['90', '90', '90']);
    expect(generateCalls()[0]!.headers['x-server-timeout']).toBe('90');

    // A part that is never answered: the person is told after the time for a person, and once more
    // for the retry, not after the time background work is given.
    stand.seen = [];
    stand.hangParts = true;
    const started = Date.now();
    const e = await failureOf(gemini(MODEL, { timeouts: { interactive: 300, other: 20_000 } }).run({ ...big, interactive: true }));
    expect(e).toMatchObject({ failure: 'unavailable', message: AI_MESSAGES.unavailable, detail: 'No answer within 1 second.' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(generateCalls()).toHaveLength(0);
  });

  it('sends every file that way once the request would be too large, in their own order', async () => {
    stand.answers = [answer('{"ok":true}')];
    const small = Buffer.from('a small picture');
    await gemini().run({ ...big, content: [{ type: 'image', mediaType: 'image/png', data: small }, ...big.content] });
    expect(lastGenerate().contents).toEqual([
      { role: 'user', parts: [{ fileData: { fileUri: `${stand.url}/v1/files/file-1`, mimeType: 'image/png' } }, { fileData: { fileUri: `${stand.url}/v1/files/file-2`, mimeType: 'application/pdf' } }, { text: 'File name: <<<quote.pdf>>>' }] },
    ]);
    expect(stand.deleted.sort()).toEqual(['files/file-1', 'files/file-2']);
  });

  it('keeps material that fits inside the request', async () => {
    stand.answers = [answer('{"ok":true}')];
    await gemini().run({ ...big, content: [{ type: 'text', text: 'x' }, { type: 'pdf', data: Buffer.alloc(14_000_000, 7) }] });
    expect(stand.seen.filter((s) => s.path.startsWith('/upload/'))).toEqual([]);
    expect(JSON.stringify(lastGenerate().contents)).toContain('inlineData');
  });

  it('deletes the uploaded file when the answer fails, too', async () => {
    stand.answers = [answer('', {}, { finishReason: 'SAFETY' })];
    expect(await failureOf(gemini().run(big))).toMatchObject({ failure: 'refused' });
    expect(stand.deleted).toEqual(['files/file-1']);

    stand.seen = [];
    stand.deleted = [];
    stand.answers = [googleError(400, 'INVALID_ARGUMENT', 'The document has no pages.')];
    expect(await failureOf(gemini().run(big))).toMatchObject({ failure: 'rejected' });
    expect(stand.deleted).toEqual(['files/file-2']);
  });

  it('waits for a file the service is still processing, and gives up on one it could not process', async () => {
    stand.uploadState = 'PROCESSING';
    stand.processingLooks = 2;
    stand.answers = [answer('{"ok":true}')];
    expect((await gemini().run(big)).output).toEqual({ ok: true });
    expect(stand.seen.filter((s) => s.method === 'GET').map((s) => s.path)).toEqual(['/v1/files/file-1', '/v1/files/file-1', '/v1/files/file-1']);
    expect(stand.seen.filter((s) => s.method === 'GET' && (s.body.length > 0 || s.query.has('cacheControl')))).toEqual([]);
    expect(stand.deleted).toEqual(['files/file-1']);

    stand.seen = [];
    stand.deleted = [];
    stand.uploadState = 'FAILED';
    expect(await failureOf(gemini().run(big))).toMatchObject({ failure: 'rejected', detail: 'The service could not process an uploaded file: The document could not be read.' });
    expect(generateCalls()).toHaveLength(0);
    expect(stand.deleted).toEqual(['files/file-2']);
  });

  it('takes an uploaded file that went missing on Google’s side as passing trouble, and a model the key cannot use still as a setup problem', async () => {
    // Still being processed, and then gone: the key works, so this is not for an administrator to fix.
    stand.uploadState = 'PROCESSING';
    stand.processingLooks = 5;
    stand.lost = true;
    expect(await failureOf(gemini().run(big))).toMatchObject({
      failure: 'unavailable',
      retryable: true,
      message: AI_MESSAGES.unavailable,
      detail: 'A file uploaded for this request was not found: 404 NOT_FOUND: File files/file-1 not found.',
    });
    expect(generateCalls()).toHaveLength(0);
    expect(stand.deleted).toEqual(['files/file-1']);

    // Ready, and then not found when the request refers to it.
    stand.seen = [];
    stand.deleted = [];
    stand.uploadState = 'ACTIVE';
    stand.lost = false;
    stand.answers = [googleError(404, 'NOT_FOUND', 'File files/file-2 not found.')];
    expect(await failureOf(gemini().run(big))).toMatchObject({ failure: 'unavailable', detail: 'A file uploaded for this request was not found: 404 NOT_FOUND: File files/file-2 not found.' });
    expect(generateCalls()).toHaveLength(1);
    expect(stand.deleted).toEqual(['files/file-2']);

    // A model this key cannot use, with an uploaded file or without one.
    for (const material of [big, request]) {
      stand.seen = [];
      stand.answers = [googleError(404, 'NOT_FOUND', 'models/gemini-9 is not found for API version v1, or is not supported for generateContent.')];
      expect(await failureOf(gemini().run(material))).toMatchObject({ failure: 'setup', detail: expect.stringContaining('The model is not available to this key') });
    }
    // Without an upload, a 404 is about the model or the address, as before.
    stand.seen = [];
    stand.answers = [googleError(404, 'NOT_FOUND', 'Requested entity was not found.')];
    expect(await failureOf(gemini().run(request))).toMatchObject({ failure: 'setup' });
  });

  it('tries an upload the service was too busy for once more, and stops at a wrong key', async () => {
    stand.uploadFailures = [googleError(503, 'UNAVAILABLE', 'Try again later.')];
    stand.answers = [answer('{"ok":true}')];
    expect((await gemini().run(big)).output).toEqual({ ok: true });
    expect(stand.deleted).toEqual(['files/file-1']);

    stand.seen = [];
    stand.deleted = [];
    stand.uploadFailures = [badKey];
    expect(await failureOf(gemini().run(big))).toMatchObject({ failure: 'setup' });
    expect(stand.seen.filter((s) => s.path === '/upload/v1/files')).toHaveLength(1);
    expect(generateCalls()).toHaveLength(0);
  });
});

describe('the key', () => {
  it('appears in none of the failures above', () => {
    expect(failures.length).toBeGreaterThan(40);
    for (const e of failures) {
      const error = e as AiError;
      expect(`${error.message} ${error.detail} ${JSON.stringify(error)}`).not.toContain(KEY);
    }
  });
});
