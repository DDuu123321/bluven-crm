// Client for the Pylon API (https://api.getpylon.com). JSON:API over HTTPS with a bearer token.
// Written from Pylon's developer documentation and checked against a live account. Fields are
// still read defensively: a value that is missing or of another type becomes null, never a crash.
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import { designPartsOf, parseMoneyToCents, siteAddressOf, type DesignPart, type EquipmentCategory, type PricedComponent, type PylonComponent, type SiteAddress } from '@bluven/core';
import { assertPublicHttpsUrl, type Resolver } from '../net';

export class PylonApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Worth trying again later: network trouble, rate limiting, server errors, or a missing token. */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'PylonApiError';
  }
}

export interface PylonProject {
  id: string;
  referenceNumber: string | null;
  isAccepted: boolean;
  manuallySold: boolean;
  hasEsignature: boolean;
  /** Pre-signed link to the signed PDF. Valid for one hour from the response. */
  esignaturePdfUrl: string | null;
  latestSignedDesignId: string | null;
  primaryDesignId: string | null;
  /** Every design of the project, oldest first as Pylon lists them. */
  designIds: string[];
  /** Where a person opens the project in Pylon. */
  inAppUrl: string;
  /** Who it is for: shown to a person before they link it, and compared with the customer of the order. */
  customerName: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  siteAddress: string | null;
  /** The same in its parts. Null when Pylon has no street. */
  address: SiteAddress | null;
  /** What Pylon knows about the site. Empty values are null. */
  site: { nmi: string | null; retailer: string | null; phases: 'one' | 'two' | 'three' | null; roofType?: string | null; storeys?: string | null; commercial?: boolean };
}

export interface PylonDesign {
  id: string;
  projectId: string | null;
  /** The name the designer gave this option in Pylon. */
  title: string | null;
  dcOutputKw: number | null;
  storageKwh: number | null;
  totalCents: number | null;
  currency: string;
  depositCents: number | null;
  webProposalUrl: string | null;
  pdfProposalUrl: string | null;
  /** The panels, inverters, batteries and other equipment it lists. Null or left out: Pylon did not say. */
  equipment?: DesignPart[] | null;
}

export interface PylonEventPage {
  events: unknown[];
  next: string | null;
}

/** What the event handlers need from Pylon. Tests supply a stub. */
export interface PylonApi {
  getSolarProject(id: string): Promise<PylonProject>;
  findProjectByReference(reference: string): Promise<PylonProject | null>;
  getSolarDesign(id: string): Promise<PylonDesign>;
  /** A component by its number. Null: Pylon has no page for it. */
  getComponent(part: Pick<DesignPart, 'sku' | 'kind'>): Promise<PylonComponent | null>;
  /** A page of the components of one kind that the company has given a price. Pass the previous page's `next` to go on. */
  listPrices(kind: PricedKind, next?: string | null): Promise<{ components: PricedComponent[]; next: string | null }>;
  /** Opens a download of a file Pylon handed us a link to (the signed proposal PDF). */
  download(url: string): Promise<Readable>;
  /** A page of Pylon's event list, newest first. Pass the previous page's `next` to go further back. */
  listEvents(next?: string | null): Promise<PylonEventPage>;
}

/** Where a project lives in Pylon's own application. Events carry the same address. */
export const pylonProjectUrl = (projectId: string): string => `https://app.getpylon.com/library/${encodeURIComponent(projectId)}`;

/**
 * Reads a project id out of what a person pasted: the address of the project (or of one of its
 * designs) in Pylon, or the bare id. Returns null for anything else.
 */
export function parsePylonProjectRef(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{4,40}$/.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'app.getpylon.com') return null;
  const match = /^\/library\/([A-Za-z0-9_-]{4,40})(?:\/|$)/.exec(url.pathname);
  return match ? match[1]! : null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);
/** "flat_concrete" as it is read: "Flat concrete". */
const inWords = (v: string | null): string | null => (v ? v.replace(/[_\s]+/g, ' ').trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : null);
const storeysInWords = (n: number | null): string | null => (n === null || n < 1 ? null : n === 1 ? 'Single' : n === 2 ? 'Double' : String(n));
const relatedId = (relationships: unknown, name: string): string | null => str(obj(obj(obj(relationships)[name]).data).id);

export function parseProject(data: unknown): PylonProject {
  const d = obj(data);
  const id = str(d.id);
  if (!id) throw new PylonApiError('Pylon returned a project without an id.', null, false);
  const a = obj(d.attributes);
  const acceptance = obj(a.acceptance);
  const address = obj(a.site_address);
  const site = obj(a.site_details);
  const designs = obj(obj(d.relationships).designs).data;
  const phases = str(site.power_phases)?.toLowerCase();
  return {
    id,
    referenceNumber: str(a.reference_number),
    isAccepted: acceptance.is_accepted === true,
    manuallySold: acceptance.manually_sold === true,
    hasEsignature: acceptance.latest_esignature === true,
    esignaturePdfUrl: str(acceptance.latest_esignature_pdf_url),
    latestSignedDesignId: relatedId(d.relationships, 'latest_signed_design'),
    primaryDesignId: relatedId(d.relationships, 'primary_design'),
    designIds: (Array.isArray(designs) ? designs : []).map((item) => str(obj(item).id)).filter((v): v is string => v !== null),
    inAppUrl: pylonProjectUrl(id),
    customerName: str(obj(a.customer_details).name),
    customerPhone: str(obj(a.customer_details).phone),
    customerEmail: str(obj(a.customer_details).email),
    siteAddress: [str(address.line1), str(address.line2), str(address.city), str(address.state), str(address.zip)].filter(Boolean).join(', ') || null,
    address: siteAddressOf({ line1: address.line1, line2: address.line2, suburb: address.city, state: address.state, postcode: typeof address.zip === 'number' ? String(address.zip) : address.zip }),
    site: {
      nmi: str(site.nmi),
      retailer: str(site.energy_retailer),
      phases: phases === 'one' || phases === 'two' || phases === 'three' ? phases : null,
      roofType: inWords(str(site.roof_type)),
      storeys: storeysInWords(num(site.number_of_storeys)),
      commercial: str(site.building_classification)?.toLowerCase() === 'commercial',
    },
  };
}

/** The lists of a design that hold equipment, with what each holds. Mounting and materials are not ordered by the piece. */
const EQUIPMENT_LISTS: readonly (readonly [list: string, kind: EquipmentCategory])[] = [
  ['module_types', 'PANEL'],
  ['inverter_types', 'INVERTER'],
  ['storage_types', 'BATTERY'],
  ['ev_charger_types', 'OTHER'],
  ['heat_pump_types', 'OTHER'],
  ['air_con_types', 'OTHER'],
];

/** What kind of equipment a line of a design's price list is. Null: none, such as labour or cable. */
function lineKind(type: string): EquipmentCategory | null {
  if (/module|panel/.test(type)) return 'PANEL';
  if (/invert/.test(type)) return 'INVERTER';
  if (/batter|storage/.test(type)) return 'BATTERY';
  return /ev_?charger|heat_?pump|air_?con/.test(type) ? 'OTHER' : null;
}

/** The equipment of a design: from its own lists, and for a kind without a list from the lines of its price. */
function equipmentOf(a: Json): DesignPart[] | null {
  const listed = EQUIPMENT_LISTS.flatMap(([list, kind]) => (Array.isArray(a[list]) ? (a[list] as unknown[]).map((v) => ({ ...obj(v), kind, quantity: num(obj(v).quantity) })) : []));
  const has = new Set(listed.map((p) => p.kind));
  const lines = (Array.isArray(a.line_items) ? a.line_items : []).flatMap((v) => {
    const line = obj(v);
    const kind = lineKind(str(line.component_type)?.toLowerCase() ?? '');
    return kind && !has.has(kind) && str(line.component_id) ? [{ sku: line.component_id, kind, description: line.description, quantity: num(line.quantity) }] : [];
  });
  const said = EQUIPMENT_LISTS.some(([list]) => Array.isArray(a[list])) || lines.length > 0;
  return said ? designPartsOf([...listed, ...lines]) : null;
}

/** Where Pylon has a component of each kind. */
const COMPONENT_PATH: Partial<Record<EquipmentCategory, string>> = { PANEL: 'solar_modules', INVERTER: 'solar_inverters', BATTERY: 'solar_batteries' };
/** The kinds of components the company's prices are read for. */
export const PRICED_KINDS = ['PANEL', 'INVERTER', 'BATTERY'] as const;
export type PricedKind = (typeof PRICED_KINDS)[number];

export function parseComponent(data: unknown, part: Pick<DesignPart, 'sku' | 'kind'>): PylonComponent | null {
  const a = obj(obj(data).attributes);
  const identity = obj(a.identity);
  const brand = str(identity.brand) ?? str(a.manufacturer) ?? str(identity.manufacturer) ?? '';
  const model = str(identity.model_number) ?? '';
  const name = str(a.name) ?? [str(identity.series), model].filter(Boolean).join(' ');
  return name ? { sku: part.sku, kind: part.kind, name, brand, model } : null;
}

/** The components of a page of the company's prices. One that Pylon did not send along is left out. */
export function parsePrices(body: Json, kind: PricedKind): PricedComponent[] {
  const included = new Map((Array.isArray(body.included) ? body.included : []).map((v) => [`${str(obj(v).type)}|${str(obj(v).id)}`, v]));
  return (Array.isArray(body.data) ? body.data : []).flatMap((v): PricedComponent[] => {
    const price = obj(v);
    const ref = obj(obj(obj(price.relationships).component).data);
    const sku = str(ref.id) ?? str(obj(price.attributes).component_sku);
    const component = sku ? parseComponent(included.get(`${str(ref.type)}|${str(ref.id)}`), { sku, kind }) : null;
    // In cents, like all money in Pylon.
    const cost = num(obj(price.attributes).cost_excl_tax);
    return component ? [{ ...component, costCents: cost === null ? null : Math.round(cost) }] : [];
  });
}

export function parseDesign(data: unknown): PylonDesign {
  const d = obj(data);
  const id = str(d.id);
  if (!id) throw new PylonApiError('Pylon returned a design without an id.', null, false);
  const a = obj(d.attributes);
  const summary = obj(a.summary);
  const pricing = obj(a.pricing);
  const quote = obj(a.proposal_quote);
  const total = num(pricing.total);
  const deposit = str(quote.deposit_amount_formatted);
  return {
    id,
    projectId: relatedId(d.relationships, 'project') ?? relatedId(d.relationships, 'solar_project'),
    title: str(a.title),
    dcOutputKw: num(summary.dc_output_kw),
    storageKwh: num(summary.storage_kwh),
    // Pylon reports the total in cents.
    totalCents: total === null ? null : Math.round(total),
    currency: (str(pricing.currency) ?? str(quote.currency) ?? 'AUD').toUpperCase(),
    depositCents: deposit ? parseMoneyToCents(deposit.replace(/[^\d.,]/g, '')) : null,
    webProposalUrl: str(summary.web_proposal_url),
    pdfProposalUrl: str(summary.pdf_proposal_url),
    equipment: equipmentOf(a),
  };
}

export interface PylonClientOptions {
  apiBase: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** How host names of download links are resolved. For tests; defaults to the system resolver. */
  resolve?: Resolver;
}

/**
 * The fields of a design that are asked for. They have to be named, and a name Pylon does not
 * know may be refused: then the next set is asked for, and remembered. The last is what the
 * quotes need; the others say more about the equipment.
 */
const DESIGN_FIELDS = ['title', 'summary', 'pricing', 'proposal_quote', 'project'];
const LISTS = EQUIPMENT_LISTS.map(([list]) => list);
const DESIGN_FIELD_SETS: readonly string[] = [[...DESIGN_FIELDS, ...LISTS, 'line_items'], [...DESIGN_FIELDS, ...LISTS.filter((l) => l !== 'storage_types'), 'line_items'], [...DESIGN_FIELDS, 'line_items'], DESIGN_FIELDS].map((fields) => fields.join(','));

/** A download link may send us on to its storage host, but not round in circles. */
const MAX_DOWNLOAD_REDIRECTS = 3;

export class PylonClient implements PylonApi {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  /** The first set of DESIGN_FIELD_SETS that Pylon takes, as far as is known. */
  private designFields = 0;

  constructor(private readonly opts: PylonClientOptions) {
    this.base = opts.apiBase.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  private async get(pathOrUrl: string): Promise<Json> {
    const token = this.opts.apiToken;
    if (!token) throw new PylonApiError('The Pylon API token is not configured.', null, true);
    // What a failure says is kept with the event and can be shown to staff. A token copied onto two
    // lines cannot go into a header, and the error that refuses it repeats the header word for
    // word; so that token is turned away first, and the token is taken out of anything else said.
    if (/[\r\n]/.test(token)) throw new PylonApiError('PYLON_API_TOKEN has a line break in the middle. Copy the token again so that it is on one line.', null, true);
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${this.base}${pathOrUrl}`;
    // Never send the token anywhere but the configured API host.
    if (new URL(url).origin !== new URL(this.base).origin) throw new PylonApiError(`Refusing to call ${new URL(url).origin} with the Pylon token.`, null, false);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.api+json' },
        signal: AbortSignal.timeout(this.timeoutMs),
        // The API has no reason to send us elsewhere, and the token must not follow a redirect.
        redirect: 'error',
      });
    } catch (e) {
      throw new PylonApiError(`Could not reach Pylon: ${e instanceof Error ? e.message.split(token).join('[removed]') : 'network error'}`, null, true);
    }
    if (!res.ok) {
      const retryable = res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429 || res.status >= 500;
      throw new PylonApiError(`Pylon answered ${res.status} for ${new URL(url).pathname}`, res.status, retryable);
    }
    try {
      return obj(await res.json());
    } catch {
      throw new PylonApiError('Pylon returned a response that is not JSON.', res.status, true);
    }
  }

  async getSolarProject(id: string): Promise<PylonProject> {
    return parseProject((await this.get(`/v1/solar_projects/${encodeURIComponent(id)}`)).data);
  }

  async findProjectByReference(reference: string): Promise<PylonProject | null> {
    const body = await this.get(`/v1/solar_projects?filter[reference_number]=${encodeURIComponent(reference)}`);
    const first = Array.isArray(body.data) ? body.data[0] : null;
    return first ? parseProject(first) : null;
  }

  async getSolarDesign(id: string): Promise<PylonDesign> {
    // The fields parameter is mandatory on design endpoints.
    for (;;) {
      const set = this.designFields;
      try {
        return parseDesign((await this.get(`/v1/solar_designs/${encodeURIComponent(id)}?fields[solar_designs]=${DESIGN_FIELD_SETS[set]}`)).data);
      } catch (e) {
        if (!(e instanceof PylonApiError) || (e.status !== 400 && e.status !== 422) || set >= DESIGN_FIELD_SETS.length - 1) throw e;
        this.designFields = Math.max(this.designFields, set + 1);
      }
    }
  }

  async getComponent(part: Pick<DesignPart, 'sku' | 'kind'>): Promise<PylonComponent | null> {
    const path = COMPONENT_PATH[part.kind];
    if (!path) return null;
    try {
      return parseComponent((await this.get(`/v1/${path}/${encodeURIComponent(part.sku)}`)).data, part);
    } catch (e) {
      // No such page, or none this token may read: what the design calls it is enough.
      if (e instanceof PylonApiError && !e.retryable) return null;
      throw e;
    }
  }

  async listPrices(kind: PricedKind, next?: string | null): Promise<{ components: PricedComponent[]; next: string | null }> {
    const body = await this.get(next ?? `/v1/component_prices?filter[component.type]=${COMPONENT_PATH[kind]}&include=component`);
    return { components: parsePrices(body, kind), next: str(obj(body.links).next) };
  }

  async download(url: string): Promise<Readable> {
    let target = url;
    for (let hop = 0; ; hop++) {
      // The link comes out of an API response. It must be HTTPS and lead to the public internet,
      // and so must every address it redirects to.
      try {
        await assertPublicHttpsUrl(target, this.opts.resolve);
      } catch (e) {
        throw new PylonApiError(e instanceof Error ? e.message : 'The download link was refused.', null, false);
      }
      let res: Response;
      try {
        // Pre-signed link: no credentials are sent.
        res = await this.fetchImpl(target, { signal: AbortSignal.timeout(60_000), redirect: 'manual' });
      } catch (e) {
        throw new PylonApiError(`Could not download the file from Pylon: ${e instanceof Error ? e.message : 'network error'}`, null, true);
      }
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop >= MAX_DOWNLOAD_REDIRECTS) throw new PylonApiError('The download link redirects too many times.', res.status, false);
        target = new URL(location, target).toString();
        continue;
      }
      if (!res.ok || !res.body) throw new PylonApiError(`Downloading the file from Pylon failed with status ${res.status}.`, res.status, res.status >= 500 || res.status === 429);
      return Readable.fromWeb(res.body as unknown as NodeWebStream<Uint8Array>);
    }
  }

  async listEvents(next?: string | null): Promise<PylonEventPage> {
    // Without the sort the list starts with the oldest event Pylon still has (30 days back),
    // 50 to a page, and nothing new would ever be reached.
    const body = await this.get(next ?? '/v1/events?sort=-created_at');
    return { events: Array.isArray(body.data) ? body.data : [], next: str(obj(body.links).next) };
  }
}
