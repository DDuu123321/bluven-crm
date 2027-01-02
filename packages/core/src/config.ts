import path from 'node:path';
import { loadRootEnv, repoRoot } from '@bluven/db';
import { DEFAULT_TIMEZONE } from './domain';

export interface AppConfig {
  /** Public base URL, no trailing slash. */
  appUrl: string;
  /** Business time zone for display and date-only values. */
  timeZone: string;
  /** Absolute directory for uploaded files. */
  storageDir: string;
  /** Upper bound for a single upload, in bytes. */
  maxUploadBytes: number;
  smtpUrl: string;
  mailFrom: string;
  /**
   * Sending email through an HTTPS relay instead of SMTP, for hosts that block outgoing SMTP.
   * The Bluven website already runs such a relay (POST /api/send-mail, header x-relay-key).
   */
  mailRelay: { url: string; key: string };
  pylon: { apiToken: string; webhookSecret: string; apiBase: string };
  /**
   * Pulling leads from the Bluven website's CMS (GET /api/crm/leads there). Off unless both the
   * address and the shared key are set.
   */
  bluvenLeads: { url: string; key: string; since: string };
  /**
   * Zoho Mail. Each salesperson connects their own mailbox by OAuth; the client id and secret
   * come from one application registered in Zoho's API console. Off unless both are set.
   * The company's account lives in Zoho's Australian data centre, hence the default addresses.
   * Zoho blocks an application that sends more than 30 API requests a minute, for a time it
   * does not disclose; `requestsPerMinute` is how many the background reading allows itself.
   */
  zoho: { clientId: string; clientSecret: string; accountsUrl: string; mailUrl: string; requestsPerMinute: number };
  /**
   * Xero, for making the invoices in the company's accounts as well. An administrator connects the
   * organisation by OAuth; the client id and secret come from one app registered with Xero. Off
   * unless both are set. The three addresses are only for tests.
   */
  xero: { clientId: string; clientSecret: string; loginUrl: string; identityUrl: string; apiUrl: string };
  /**
   * The assistant: summaries, reply drafts, reading attachments, bills and the accepted quote,
   * the brief for operations. It uses Google's Gemini API or Anthropic's API. AI_PROVIDER names
   * one; without it, Gemini when GEMINI_API_KEY is set, else Anthropic when ANTHROPIC_API_KEY is
   * set. Off unless the chosen service's key is set. `problem` says why it is off when a setting
   * cannot be used: AI_PROVIDER names neither service (`provider` is then null), or the chosen
   * service's key cannot be a key (`apiKey` is then empty). `baseUrl` is only for tests and for a
   * gateway in front of the API.
   */
  ai: { provider: AiProvider | null; apiKey: string; model: string; baseUrl: string; problem: string };
  /**
   * Whether an administrator may empty the system and start over (see services/clear-data.ts).
   * For while it is being tried out: off unless it is switched on, and it only permits. Nothing is
   * cleared because of it until an administrator does so by hand.
   */
  allowClearingData: boolean;
}

/** The services the assistant can use. */
export const AI_PROVIDERS = ['gemini', 'anthropic'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** The model each service is asked for when AI_MODEL is not set. */
export const DEFAULT_AI_MODEL: Record<AiProvider, string> = { gemini: 'gemini-4-hydrogen', anthropic: 'claude-opus-5-5' };

/** Where each service's key goes, for the messages that tell an administrator what to set. */
export const AI_KEY_VARIABLE: Record<AiProvider, string> = { gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };

/** How each service is named on the pages. */
export const AI_PROVIDER_LABEL: Record<AiProvider, string> = { gemini: 'Google Gemini', anthropic: 'Anthropic' };

/**
 * Whether a key, already trimmed, cannot be one. Keys are one run of visible ASCII. A space, a
 * line break or any other character means more than the key was pasted: a note, or a placeholder
 * left from a template, which may well be in Chinese. So does a value in angle brackets.
 */
function notAKey(key: string): boolean {
  return /[^\x21-\x7e]/.test(key) || (key.startsWith('<') && key.endsWith('>'));
}

/**
 * Which service the assistant uses and how it reaches it. A value of AI_PROVIDER that names
 * neither service switches the assistant off instead of guessing: a guess could send customers'
 * material to a service nobody chose. So does a key that cannot be one; the service is the one
 * chosen, so that the page names it. Neither value is repeated in the message, since a key pasted
 * into the wrong variable, or with a note around it, would otherwise end up on a page and in the logs.
 */
function assistantSettings(env: NodeJS.ProcessEnv): AppConfig['ai'] {
  const named = env.AI_PROVIDER?.trim().toLowerCase() ?? '';
  const keys: Record<AiProvider, string> = { gemini: env.GEMINI_API_KEY?.trim() ?? '', anthropic: env.ANTHROPIC_API_KEY?.trim() ?? '' };
  const model = env.AI_MODEL?.trim() ?? '';
  if (named && !(AI_PROVIDERS as readonly string[]).includes(named)) {
    return { provider: null, apiKey: '', model, baseUrl: '', problem: 'AI_PROVIDER has to be gemini or anthropic, or be left out. The assistant is off until it is corrected.' };
  }
  const provider: AiProvider = named ? (named as AiProvider) : keys.gemini ? 'gemini' : keys.anthropic ? 'anthropic' : 'gemini';
  if (notAKey(keys[provider])) {
    const variable = AI_KEY_VARIABLE[provider];
    return {
      provider,
      apiKey: '',
      model: model || DEFAULT_AI_MODEL[provider],
      baseUrl: '',
      problem: `${variable} is not a key as it stands: it has a space, a line break or a character outside plain ASCII in it, or it is a placeholder in angle brackets. Paste only the key, with nothing around it. The assistant is off until it is corrected.`,
    };
  }
  const baseUrl = provider === 'gemini' ? env.GEMINI_BASE_URL : env.ANTHROPIC_BASE_URL;
  return { provider, apiKey: keys[provider], model: model || DEFAULT_AI_MODEL[provider], baseUrl: (baseUrl?.trim() ?? '').replace(/\/+$/, ''), problem: '' };
}

/** Whether a setting that is either on or off is on. Anything else than one of these words leaves it off. */
const switchedOn = (value: string | undefined): boolean => ['yes', 'true', 'on', '1'].includes(value?.trim().toLowerCase() ?? '');

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  if (cached) return cached;
  loadRootEnv();
  const env = process.env;
  const storage = env.STORAGE_DIR?.trim() || './data/storage';
  const maxMb = Number(env.MAX_UPLOAD_MB ?? '500');
  const zohoRate = Number(env.ZOHO_REQUESTS_PER_MINUTE ?? '24');
  cached = {
    appUrl: (env.APP_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, ''),
    timeZone: env.APP_TIMEZONE?.trim() || DEFAULT_TIMEZONE,
    storageDir: path.isAbsolute(storage) ? storage : path.resolve(repoRoot(), storage),
    maxUploadBytes: (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 500) * 1024 * 1024,
    smtpUrl: env.SMTP_URL?.trim() ?? '',
    mailFrom: env.MAIL_FROM?.trim() || 'Bluven CRM <crm@localhost>',
    mailRelay: { url: env.MAIL_RELAY_URL?.trim() ?? '', key: env.MAIL_RELAY_KEY?.trim() ?? '' },
    pylon: {
      apiToken: env.PYLON_API_TOKEN?.trim() ?? '',
      webhookSecret: env.PYLON_WEBHOOK_SECRET?.trim() ?? '',
      apiBase: (env.PYLON_API_BASE?.trim() || 'https://api.getpylon.com').replace(/\/+$/, ''),
    },
    bluvenLeads: {
      url: env.BLUVEN_LEADS_URL?.trim() ?? '',
      key: env.BLUVEN_LEADS_KEY?.trim() ?? '',
      since: env.BLUVEN_LEADS_SINCE?.trim() ?? '',
    },
    zoho: {
      clientId: env.ZOHO_CLIENT_ID?.trim() ?? '',
      clientSecret: env.ZOHO_CLIENT_SECRET?.trim() ?? '',
      accountsUrl: (env.ZOHO_ACCOUNTS_URL?.trim() || 'https://accounts.zoho.com.au').replace(/\/+$/, ''),
      mailUrl: (env.ZOHO_MAIL_URL?.trim() || 'https://mail.zoho.com.au').replace(/\/+$/, ''),
      requestsPerMinute: Number.isFinite(zohoRate) && zohoRate >= 1 ? Math.min(120, Math.floor(zohoRate)) : 24,
    },
    xero: {
      clientId: env.XERO_CLIENT_ID?.trim() ?? '',
      clientSecret: env.XERO_CLIENT_SECRET?.trim() ?? '',
      loginUrl: (env.XERO_LOGIN_URL?.trim() || 'https://login.xero.com').replace(/\/+$/, ''),
      identityUrl: (env.XERO_IDENTITY_URL?.trim() || 'https://identity.xero.com').replace(/\/+$/, ''),
      apiUrl: (env.XERO_API_URL?.trim() || 'https://api.xero.com').replace(/\/+$/, ''),
    },
    ai: assistantSettings(env),
    allowClearingData: switchedOn(env.ALLOW_CLEARING_DATA),
  };
  return cached;
}

/** For tests. */
export function resetConfigCache(): void {
  cached = undefined;
}

/**
 * How notification e-mails leave this server, or null when they cannot: through the HTTPS
 * relay when both its address and its key are set, else by SMTP when that is set. The worker
 * sends by this, and the pages that offer anything to do with these e-mails ask the same question.
 */
export function notificationEmailRoute(config: Pick<AppConfig, 'mailRelay' | 'smtpUrl'> = getConfig()): 'relay' | 'smtp' | null {
  if (config.mailRelay.url && config.mailRelay.key) return 'relay';
  return config.smtpUrl ? 'smtp' : null;
}

/** How much of an address that is not valid is shown. */
const SHOWN_OF_ADDRESS = 100;

/**
 * The host of a web address from the settings, for a log line or a page, or a note that the
 * address is not valid. A mistyped optional address must not stop anything where it is only
 * described: at start-up that would stop the worker, and in the single container the whole CRM
 * with it. Only for addresses that hold no secret, as the note repeats what was typed, cut short.
 */
export function hostOf(address: string): string {
  try {
    const url = new URL(address);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.host) return url.host;
  } catch {
    // Said below.
  }
  const typed = address.length > SHOWN_OF_ADDRESS ? `${address.slice(0, SHOWN_OF_ADDRESS)}…` : address;
  return `an address that is not valid ("${typed}")`;
}

/**
 * Why something that needs two settings is off, for a log line. When only one of the two is
 * there it names the one that is missing. Said of both alike, a variable whose name was mistyped
 * reads as if nothing had been filled in, and the person looks in the wrong place. Only the
 * names are given, never a value.
 */
export function missingOfPair(first: [name: string, value: string], second: [name: string, value: string]): string {
  if (!first[1] && !second[1]) return `${first[0]} and ${second[0]} not set`;
  const [there, missing] = first[1] ? [first, second] : [second, first];
  return `${there[0]} is set, ${missing[0]} is not`;
}
