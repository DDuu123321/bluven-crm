// A stand-in for the language model's service, for the end-to-end tests. It speaks both services
// the CRM can use: Google's Gemini API (generateContent), which the tests use, and Anthropic's
// Messages API, which no test uses now: the tests always run with Gemini (modelEnv in ../env.ts).
// It accepts the same request the real service does and answers each kind of work with a fixed,
// plausible answer, so the tests exercise the application's own client code without spending anything.
import http from 'node:http';
import { E2E } from '../env';

interface Seen {
  kind: string;
  model: string;
  effort: string | null;
  files: string[];
  text: string;
}
const seen: Seen[] = [];

// A test can have the next answer held back until it lets it go, the way the real service takes
// its time. It is let go by itself after a while, so a test that fails does not leave the others waiting.
const HELD_AT_MOST_MS = 20_000;
let hold: { wait: Promise<void>; letGo: () => void } | null = null;
let holdNext = false;
function heldBack(): Promise<void> {
  if (!holdNext) return Promise.resolve();
  holdNext = false;
  let letGo = () => {};
  const wait = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, HELD_AT_MOST_MS);
    letGo = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  hold = { wait, letGo };
  return wait;
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const kindOf = (system: string): string =>
  system.startsWith('You sort the files')
    ? 'attachment'
    : system.startsWith('You read Australian electricity bills')
      ? 'bill'
      : system.startsWith('You write the handover brief')
        ? 'brief'
        : system.startsWith('You read the quote a customer of Bluven accepted')
          ? 'quote'
          : system.startsWith('You help a salesperson')
            ? 'reply'
            : system.startsWith('You work inside the customer system')
              ? 'summary'
              : 'unknown';

function answer(kind: string, text: string): unknown {
  switch (kind) {
    case 'summary':
      return {
        headline: 'New enquiry for solar and a battery; nobody has spoken to the customer yet.',
        situation: 'The enquiry came in through the website. The customer wants solar with a battery and mentioned a tiled roof.',
        wants: ['Solar with a battery', 'Installation before summer'],
        concerns: ['Whether the tiled roof is suitable'],
        promises: [],
        nextStep: 'Call the customer and ask for a recent electricity bill.',
        facts: [{ label: 'Roof', value: 'Tiled, north-facing', source: 'enquiry form' }],
        hints: [{ field: 'roofType', value: 'Tile', source: 'enquiry form', sourceZh: '询价表' }],
        zh: {
          headline: '新的询价，想装光伏和电池，还没有人联系过客户。',
          situation: '询价来自网站。客户想要光伏加电池，并提到屋顶是瓦的。',
          wants: ['光伏加电池', '夏天之前装好'],
          concerns: ['瓦屋顶是否适合'],
          promises: [],
          nextStep: '打电话给客户，要一张最近的电费账单。',
          facts: [{ label: '屋顶', value: '瓦屋顶，朝北', source: '询价表' }],
        },
      };
    case 'attachment':
      return { folder: 'electricity_bill', confidence: 'high', description: 'AGL electricity bill for August to October 2026', zh: { description: 'AGL 2026 年 8 月到 10 月的电费账单' } };
    case 'bill':
      return {
        isBill: true,
        retailer: 'AGL',
        nmi: '41031234567',
        accountHolder: 'Ava Assist',
        supplyAddress: '8 Summary St, Epping NSW 2121',
        periodFrom: '2026-08-01',
        periodTo: '2026-10-31',
        usageKwh: 1656,
        averageDailyKwh: 18,
        amountDue: 612.4,
        tariff: 'Single rate',
        solarExportKwh: null,
        notes: '',
        zh: { tariff: '单一费率', notes: '' },
      };
    case 'reply': {
      const wants = /## What the salesperson wants to say\n(.+)/.exec(text)?.[1] ?? '';
      return { subject: 'ignored for a reply', body: `Hi Ava,\n\nThanks for the bill, that is all I need for the design.${wants ? ` ${wants}.` : ''} We can install on [installation date].\n\nSam` };
    }
    case 'brief':
      return {
        overview: 'Ava Assist bought a 6.6 kW solar system for her house in Epping.',
        system: ['6.6 kW solar', '$9,000.00 in total, $900.00 deposit received'],
        site: ['Tiled roof', 'About 18 kWh a day according to the AGL bill'],
        customer: ['Prefers e-mail'],
        promises: ['Installation before summer'],
        open: ['Supply phase is not recorded'],
        zh: {
          overview: 'Ava Assist 为 Epping 的家买了一套 6.6 kW 的光伏系统。',
          system: ['6.6 kW 光伏', '总价 $9,000.00，已收定金 $900.00'],
          site: ['瓦屋顶', '按 AGL 的账单，每天约用 18 kWh'],
          customer: ['希望用邮件联系'],
          promises: ['夏天之前装好'],
          open: ['没有记录供电是几相'],
        },
      };
    case 'quote':
      // Read as a quote for panels, a backup circuit and freight. The panels are worded unlike
      // anything in the catalogue and not matched to it, whatever the tests before put there.
      return {
        isQuote: true,
        items: [
          { text: 'Mono 440W solar panels', quantity: 15, kind: 'GOODS', catalogueId: null },
          { text: 'Backup circuit for the fridge', quantity: 1, kind: 'WORK', catalogueId: null },
          { text: 'Freight', quantity: 1, kind: 'FEE', catalogueId: null },
        ],
        notes: '',
        zh: { notes: '' },
      };
    default:
      return {};
  }
}

/** A file comes without its name. The name is in the text, between the marks put around everything that came from outside. */
const fileNameIn = (text: string): string => /^File name: <<<(.*)>>>$/m.exec(text)?.[1] ?? '';

type Send = (status: number, body: unknown) => void;

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
}

/** Google's generateContent, as the SDK sends it: POST /v1/models/{model}:generateContent. */
async function gemini(req: http.IncomingMessage, url: URL, model: string, send: Send): Promise<void> {
  const fail = (status: number, googleStatus: string, message: string, reason?: string) =>
    send(status, { error: { code: status, message, status: googleStatus, ...(reason ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] } : {}) } });
  // The key travels in a header. One in the address would end up in logs along the way.
  if (url.searchParams.has('key')) return fail(400, 'INVALID_ARGUMENT', 'This stand-in expects the key in the x-goog-api-key header only.');
  // A wrong key gets 400 from this service, with the reason API_KEY_INVALID.
  if (req.headers['x-goog-api-key'] !== 'e2e-model-key') return fail(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID');

  const body = JSON.parse((await readBody(req)).toString()) as {
    contents?: { role?: string; parts?: GeminiPart[] }[];
    systemInstruction?: { parts?: { text?: string }[] };
    store?: boolean;
    cacheControl?: { mode?: string } | null;
    generationConfig?: {
      responseMimeType?: string;
      responseJsonSchema?: unknown;
      responseSchema?: unknown;
      thinkingConfig?: { thinkingLevel?: string; thinkingBudget?: number };
      temperature?: number;
      topP?: number;
      topK?: number;
      cacheControl?: unknown;
    };
  };
  const config = body.generationConfig ?? {};
  // The real service refuses some of these and ignores others; the stand-in refuses them all, so a regression shows up here.
  if (config.responseMimeType !== 'application/json' || !config.responseJsonSchema) return fail(400, 'INVALID_ARGUMENT', 'responseMimeType application/json with responseJsonSchema is required by this stand-in.');
  if ('responseSchema' in config) return fail(400, 'INVALID_ARGUMENT', 'responseSchema is not used by this application.');
  if ('temperature' in config || 'topP' in config || 'topK' in config) return fail(400, 'INVALID_ARGUMENT', 'sampling parameters are not accepted');
  // Not something the real service insists on: the application asks for its requests to be left out of the project's logs.
  if (body.store !== false) return fail(400, 'INVALID_ARGUMENT', 'This stand-in expects store: false.');
  const level = config.thinkingConfig?.thinkingLevel;
  if (level && config.thinkingConfig?.thinkingBudget !== undefined) return fail(400, 'INVALID_ARGUMENT', 'thinkingLevel and thinkingBudget cannot both be set.');
  if (model.startsWith('gemini-4') && level === 'MINIMAL') return fail(400, 'INVALID_ARGUMENT', 'This model does not support the MINIMAL thinking level.');
  // Writes to the cache are charged on Gemini 4 models, so the application turns them off on each
  // request to one. The field goes at the top level of the request; mode OFF is the only one it sends.
  if ('cacheControl' in config) return fail(400, 'INVALID_ARGUMENT', 'cacheControl belongs at the top level of the request, not in generationConfig.');
  if ('cacheControl' in body && body.cacheControl?.mode !== 'OFF') return fail(400, 'INVALID_ARGUMENT', 'This stand-in accepts cacheControl only with mode OFF.');
  if (model.startsWith('gemini-4') && body.cacheControl?.mode !== 'OFF') return fail(400, 'INVALID_ARGUMENT', 'This stand-in expects cacheControl with mode OFF on each request to a Gemini 4 model.');

  const parts = (body.contents ?? []).flatMap((c) => c.parts ?? []);
  const text = parts.map((p) => p.text ?? '').join('\n');
  const kind = kindOf((body.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n'));
  const fileName = fileNameIn(text);
  // Named the way the Anthropic route names them, so the tests read the same for both.
  const files = parts.flatMap((p) => {
    const file = p.inlineData ?? p.fileData;
    return file ? [`${file.mimeType === 'application/pdf' ? 'document' : 'image'}:${fileName}`] : [];
  });
  seen.push({ kind, model, effort: level ? level.toLowerCase() : null, files, text });
  await heldBack();
  return send(200, {
    candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer(kind, text)) }] }, finishReason: 'STOP', index: 0 }],
    usageMetadata: { promptTokenCount: 1500 + text.length, candidatesTokenCount: 250, thoughtsTokenCount: 0, totalTokenCount: 1750 + text.length },
    modelVersion: model,
    responseId: `resp_${seen.length}`,
  });
}

const server = http.createServer(async (req, res) => {
  const send: Send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  try {
    const url = new URL(req.url ?? '/', E2E.modelUrl);
    const path = url.pathname;
    if (path === '/health') return send(200, { ok: true });
    if (path === '/__test/requests') return send(200, seen);
    if (path === '/__test/hold') {
      holdNext = true;
      return send(200, { ok: true });
    }
    if (path === '/__test/release') {
      holdNext = false;
      hold?.letGo();
      hold = null;
      return send(200, { ok: true });
    }
    const geminiModel = /^\/v1\/models\/([^/:]+):generateContent$/.exec(path)?.[1];
    if (geminiModel && req.method === 'POST') return await gemini(req, url, decodeURIComponent(geminiModel), send);
    if (path !== '/v1/messages' || req.method !== 'POST') return send(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
    if (req.headers.authorization !== 'Bearer e2e-model-key' && req.headers['x-api-key'] !== 'e2e-model-key') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });

    const body = JSON.parse((await readBody(req)).toString()) as {
      model: string;
      system?: string;
      messages: { role: string; content: { type: string; text?: string }[] }[];
      output_config?: { effort?: string; format?: { type: string } };
    };
    // The real service refuses these; so does the stand-in, so a regression shows up here.
    if (body.output_config?.format?.type !== 'json_schema') return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format is required by this stand-in' } });
    if ('temperature' in body || 'top_p' in body || 'top_k' in body) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'sampling parameters are not accepted' } });

    const blocks = body.messages.flatMap((m) => m.content);
    const text = blocks.map((b) => b.text ?? '').join('\n');
    const kind = kindOf(body.system ?? '');
    const fileName = fileNameIn(text);
    seen.push({ kind, model: body.model, effort: body.output_config?.effort ?? null, files: blocks.filter((b) => b.type !== 'text').map((b) => `${b.type}:${fileName}`), text });
    return send(200, {
      id: `msg_${seen.length}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: JSON.stringify(answer(kind, text)) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1500 + text.length, output_tokens: 250, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
  } catch (e) {
    return send(500, { type: 'error', error: { type: 'api_error', message: e instanceof Error ? e.message : String(e) } });
  }
});

server.listen(E2E.modelPort, '127.0.0.1', () => console.log(`stand-in for the language model on ${E2E.modelUrl}`));
