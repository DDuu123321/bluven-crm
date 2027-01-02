// The models there are. In Australia only equipment on the official lists of approved products can
// be installed with a rebate, so the catalogue is filled from those lists: every panel, inverter and
// battery is there to be found, ordered and counted, and what the company works with itself is told
// apart from the rest. How a list is read, and how a model is recognised wherever it is written. Pure
// functions, safe for browser code.
import { formatKw, formatKwh } from './format';
import { MAX_BATTERY_WH, MIN_BATTERY_WH, lineKey, type EquipmentCategory } from './purchasing';

/** The kinds the official lists are kept by. */
export const LISTED_KINDS = ['PANEL', 'INVERTER', 'BATTERY'] as const;
export type ListedKind = (typeof LISTED_KINDS)[number];

/** Who publishes the lists, and how their licence asks for it to be said. */
export const LIST_SOURCE = {
  name: 'Clean Energy Regulator',
  page: 'https://cer.gov.au/document_page/cec-approved-solar-batteries',
  licence: 'https://creativecommons.org/licenses/by/4.0/',
} as const;

/** The files the lists are published as, renewed in place. */
export const LIST_FILES: Record<ListedKind, string> = {
  PANEL: 'https://cer.gov.au/document/cec-approved-pv-modules-0',
  INVERTER: 'https://cer.gov.au/document/cec-approved-inverters-0',
  BATTERY: 'https://cer.gov.au/document/cec-approved-solar-batteries-0',
};

/** The most an inverter gives, in W AC. Anything above is a slip of the keyboard. */
export const MAX_INVERTER_WATTS = 2_000_000;

// ---------------------------------------------------------------------------
// Model numbers
// ---------------------------------------------------------------------------

/** Letters and digits only. A plus sign tells two models apart ("HVM" and "HVM+"), so it stays as a word. */
const squeeze = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\+/g, 'plus')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** The standard a product was approved by, as the lists and Pylon put it behind the model number: "(IEC 61215-2021)", "(AS4777-2 2020)", "(2016 / 2021)". */
const STANDARD = /\s*\((?:IEC|AS(?:\/NZS)?\s?\d|20\d\d)[^()]*\)?\s*$/i;

/** A model number without the standard behind it. What else stands in brackets belongs to it: "CHSM54N(BLH)-HC-435". */
export function withoutStandard(model: string): string {
  let rest = model.replace(/\s+/g, ' ').trim();
  for (;;) {
    const next = rest.replace(STANDARD, '').trim();
    if (next === rest || !next) return rest;
    rest = next;
  }
}

/** What a model number is compared and looked up by. Empty: there is nothing in it. */
export const modelKeyOf = (model: string): string => squeeze(withoutStandard(model));

/** The most words a model number has, such as "Battery-Box Premium HVS 5.1". */
const WORDS_OF_A_MODEL = 8;
const WORDS_READ = 60;

/** "SMILE-B5 II" is a model of its own, and not the "SMILE-B5". */
const NUMERAL = /^(?:ii|iii|iv|v|vi|vii|viii)$/;

/**
 * What may be a model number in a wording, as modelKeyOf has it: every run of whole words with a
 * letter and a digit in it. "SG5.0RS-L" is not "SG5.0RS": a number counts only where it is whole.
 */
export function modelsNamedIn(text: string): string[] {
  const words = text
    .split(/[\s,;:()[\]{}|"“”]+/)
    .map(squeeze)
    .filter(Boolean)
    .slice(0, WORDS_READ);
  const runs = new Set<string>();
  words.forEach((_, from) => {
    let run = '';
    words.slice(from, from + WORDS_OF_A_MODEL).forEach((word, i) => {
      run += word;
      if (run.length >= 3 && run.length <= 80 && /\p{L}/u.test(run) && /\p{N}/u.test(run) && !NUMERAL.test(words[from + i + 1] ?? '')) runs.add(run);
    });
  });
  return [...runs];
}

/** An entry as it is looked for by its model number. */
export interface ModelEntry {
  modelKey?: string;
  brand?: string;
  /** Nobody has used it yet. */
  library?: boolean;
}

/** A model number shorter than this, such as "KH10", counts only beside its maker's name. */
const SPEAKS_FOR_ITSELF = 5;

/**
 * The entry whose whole model number stands in a wording. Where several do, the longest, when it
 * says all the others say: "SMILE-B5 II" and not "SMILE-B5". Two different models in one wording are
 * none. Of two entries with the same number, the one the company uses, or the one whose maker is named.
 */
export function modelFor<T extends ModelEntry>(text: string, entries: readonly T[]): T | null {
  const named = new Set(modelsNamedIn(text));
  const words = squeeze(text);
  const makerNamed = (e: T): boolean => !!e.brand && words.includes(squeeze(e.brand));
  const fits = entries.filter((e) => e.modelKey && named.has(e.modelKey) && (e.modelKey.length >= SPEAKS_FOR_ITSELF || makerNamed(e)));
  const longest = fits.reduce((best, e) => (e.modelKey!.length > best.length ? e.modelKey! : best), '');
  if (!longest || fits.some((e) => !longest.includes(e.modelKey!))) return null;
  const same = fits.filter((e) => e.modelKey === longest);
  const only = (some: readonly T[]): T | null => (some.length === 1 ? some[0]! : null);
  return only(same) ?? only(same.filter((e) => !e.library)) ?? only(same.filter(makerNamed));
}

/** A model number this long is hardly ever that of two makers. */
const SAYS_THE_MAKER = 8;

/**
 * Which of some listed products something the company has is. Where its model number is on record
 * that decides; otherwise the one that stands in its name. The maker has to be the same, unless the
 * number is long enough to be one product's alone.
 */
export function listedAs<T extends ModelEntry>(entry: { name: string; brand: string; model: string }, listed: readonly T[]): T | null {
  const key = modelKeyOf(entry.model);
  const sameMaker = (m: T): boolean => !entry.brand || brandOf(entry.brand) === m.brand;
  const fits = listed.filter((m) => sameMaker(m) || (m.modelKey ?? '').length >= SAYS_THE_MAKER);
  const same = key ? fits.filter((m) => m.modelKey === key) : [];
  // Two makers have the number, and nobody has written down whose this is: that is not guessed.
  if (same.length > 1) return entry.brand ? (same.find(sameMaker) ?? null) : null;
  if (same.length === 1) return same[0]!;
  return modelFor(`${entry.brand} ${entry.name}`, fits);
}

/** The model numbers to look for among the listed products for it. */
export const modelsOf = (entry: { name: string; brand: string; model: string }): string[] => [...new Set([modelKeyOf(entry.model), ...modelsNamedIn(`${entry.brand} ${entry.name}`)])].filter(Boolean);

// ---------------------------------------------------------------------------
// Makers
// ---------------------------------------------------------------------------

/**
 * The name a maker is known by, by how the name on the list begins. The lists name the company that
 * holds the approval ("Ginlong Technologies Co Ltd"), and write one brand in several ways.
 */
const KNOWN_BRANDS: readonly (readonly [start: string, brand: string])[] = [
  ['alphaess', 'Alpha ESS'],
  ['csisolar', 'Canadian Solar'],
  ['canadiansolar', 'Canadian Solar'],
  ['jinko', 'Jinko Solar'],
  ['zhejiangjinko', 'Jinko Solar'],
  ['trina', 'Trina Solar'],
  ['jasolar', 'JA Solar'],
  ['chintnewenergy', 'Astronergy'],
  ['sungrow', 'Sungrow'],
  ['tongwei', 'TW Solar'],
  ['twsolar', 'TW Solar'],
  ['zhejiangaiko', 'Aiko'],
  ['aiko', 'Aiko'],
  ['longi', 'LONGi'],
  ['goodwe', 'GoodWe'],
  ['hengdiangroupdmegc', 'DMEGC'],
  ['dmegc', 'DMEGC'],
  ['risen', 'Risen'],
  ['winwinprecision', 'Winaico'],
  ['changzhoueging', 'EGing PV'],
  ['gokin', 'Gokin Solar'],
  ['dassolar', 'DAS Solar'],
  ['phonosolar', 'Phono Solar'],
  ['hanersun', 'Hanersun'],
  ['jiangsurunergy', 'Runergy'],
  ['jiangsuseraphim', 'Seraphim'],
  ['suzhoutalesun', 'Talesun'],
  ['wuxisuntech', 'Suntech Power'],
  ['suntech', 'Suntech Power'],
  ['solahart', 'Solahart'],
  ['hdhyundai', 'Hyundai'],
  ['hyundai', 'Hyundai'],
  ['gclsystem', 'GCL'],
  ['jolywood', 'Jolywood'],
  ['yinglienergy', 'Yingli'],
  ['tindo', 'Tindo Solar'],
  ['znshine', 'ZNShine'],
  ['ningboulica', 'Ulica Solar'],
  ['tclzhonghuan', 'TCL Solar'],
  ['maxeon', 'Maxeon'],
  ['dahsolar', 'DAH Solar'],
  ['leapton', 'Leapton'],
  ['recsolar', 'REC'],
  ['renesola', 'ReneSola'],
  ['rinnai', 'Rinnai'],
  ['sigenergy', 'Sigenergy'],
  ['shanghaisigen', 'Sigenergy'],
  ['foxess', 'Fox ESS'],
  ['ginlong', 'Solis'],
  ['solis', 'Solis'],
  ['guangzhousanjing', 'SAJ'],
  ['saj', 'SAJ'],
  ['ningbodeye', 'Deye'],
  ['deye', 'Deye'],
  ['solax', 'SolaX Power'],
  ['fronius', 'Fronius'],
  ['shenzhensofar', 'Sofar'],
  ['sofar', 'Sofar'],
  ['shenzhengrowatt', 'Growatt'],
  ['growatt', 'Growatt'],
  ['hiconics', 'Hiconics'],
  ['hoymiles', 'Hoymiles'],
  ['pylontech', 'Pylontech'],
  ['dongguanhinen', 'Hinen'],
  ['hinen', 'Hinen'],
  ['aiswei', 'Solplanet'],
  ['solplanet', 'Solplanet'],
  ['wuxisolinteg', 'Solinteg'],
  ['solinteg', 'Solinteg'],
  ['smaaustralia', 'SMA'],
  ['smasolar', 'SMA'],
  ['jiangsuweiheng', 'WHES'],
  ['solaredge', 'SolarEdge'],
  ['ecoflow', 'EcoFlow'],
  ['altenergypower', 'APsystems'],
  ['apstorage', 'APsystems'],
  ['apsystems', 'APsystems'],
  ['ningbosunways', 'Sunways'],
  ['ipotisedge', 'PotisEdge'],
  ['potisedge', 'PotisEdge'],
  ['sunsynk', 'Sunsynk'],
  ['enphase', 'Enphase'],
  ['tesla', 'Tesla'],
  ['bytewatt', 'Bytewatt'],
  ['zhejianghyxi', 'HYXiPower'],
  ['hyxipower', 'HYXiPower'],
  ['victron', 'Victron Energy'],
  ['ankersolix', 'Anker Solix'],
  ['anker', 'Anker'],
  ['shenzhengivenergy', 'GivEnergy'],
  ['givenergy', 'GivEnergy'],
  ['redback', 'Redback Technologies'],
  ['shenzhenkstar', 'Kstar'],
  ['kstar', 'Kstar'],
  ['dyness', 'Dyness'],
  ['istore', 'iStore'],
  ['afore', 'Afore'],
  ['huizhouroypow', 'RoyPow'],
  ['roypow', 'RoyPow'],
  ['deltaelectronics', 'Delta'],
  ['shanweibyd', 'BYD'],
  ['shenzhenbyd', 'BYD'],
  ['byd', 'BYD'],
  ['gdmidea', 'Midea'],
  ['midea', 'Midea'],
  ['huawei', 'Huawei'],
  ['selectronic', 'Selectronic'],
  ['sonnen', 'sonnen'],
  ['wanbang', 'Star Charge'],
  ['starcharge', 'Star Charge'],
  ['shenzhenpoweroak', 'BLUETTI'],
  ['bluetti', 'BLUETTI'],
  ['franklinwh', 'FranklinWH'],
  ['shenzhensinexcel', 'Sinexcel'],
  ['esysunhome', 'ESY Sunhome'],
  ['felicity', 'Felicity'],
  ['guangdongfelicity', 'Felicity'],
  ['shanghaipytes', 'Pytes'],
  ['pytes', 'Pytes'],
  ['lgenergy', 'LG'],
  ['lgresu', 'LG'],
  ['clenergy', 'Clenergy'],
  ['eachenergy', 'Each Energy'],
  ['ambrion', 'Ambrion'],
  ['redx', 'REDX'],
  ['guangdongredx', 'REDX'],
  ['hopetrek', 'HopeTrek'],
  ['srne', 'SRNE'],
  ['soltaro', 'Soltaro'],
  ['lavo', 'LAVO'],
  ['myenergi', 'myenergi'],
  ['mustenergy', 'MUST'],
  ['renox', 'Renox'],
  ['koyoe', 'Koyoe'],
  ['jiangsukoyoe', 'Koyoe'],
  ['rctpower', 'RCT Power'],
  ['jiangsurct', 'RCT Power'],
  ['olipower', 'OLiPower'],
  ['shenzhenolipower', 'OLiPower'],
  ['shenzhenatess', 'ATESS'],
  ['guangdonglesso', 'Lesso'],
  ['qingdaonahui', 'Nahui'],
  ['nahui', 'Nahui'],
  ['csebattery', 'CSE'],
  ['cseenergy', 'CSE'],
  ['zycenergy', 'ZYC Energy'],
];

/** What a company's name ends with and its brand does not. */
const COMPANY_WORDS = new Set(['co', 'company', 'ltd', 'limited', 'pty', 'inc', 'corp', 'corporation', 'gmbh', 'kg', 'ag', 'spa', 'srl', 'bv', 'sa', 'pte', 'llc', 'plc', 'holding', 'holdings', 'group', '&', '']);

/** "QINGDAO NAHUI" is read more easily as "Qingdao Nahui". Short words may be initials: "DAS", "GCL". */
const calm = (word: string): string => ((word.length > 4 || word === 'NEW') && word === word.toUpperCase() && /^\p{L}+$/u.test(word) ? word[0]! + word.slice(1).toLowerCase() : word);

/** The brand of a maker: the name it is known by, or else its name without what only says what kind of company it is. */
export function brandOf(maker: string): string {
  const name = maker.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const key = squeeze(name);
  const known = KNOWN_BRANDS.find(([start]) => key.startsWith(start));
  if (known) return known[1];
  const words = name.replace(/\s*\([^()]*\)/g, ' ').trim().split(/\s+/);
  while (words.length > 1) {
    const last = words[words.length - 1]!.replace(/[.,]/g, '').toLowerCase();
    if (!COMPANY_WORDS.has(last) && last.length > 1) break;
    words.pop();
  }
  return words.map(calm).join(' ').replace(/[.,]+$/, '') || name;
}

// ---------------------------------------------------------------------------
// The lists
// ---------------------------------------------------------------------------

/** One approved product, as the catalogue keeps it. */
export interface ListedModel {
  /** What it is on the list: kind, brand and model number. */
  key: string;
  category: ListedKind;
  brand: string;
  /** The company whose product it is, as the list names it. */
  maker: string;
  series: string;
  model: string;
  modelKey: string;
  name: string;
  /** A panel's rated power in W DC, or an inverter's in W AC; of a battery, that of the inverter built into it. */
  watts: number | null;
  usableWh: number | null;
  nominalWh: number | null;
  /** The last day the approval holds. */
  approvedUntil: Date;
}

export interface OfficialList {
  kind: ListedKind;
  /** The products whose approval holds, each once. */
  models: ListedModel[];
  /** How many rows the list has, those that have run out among them. */
  rows: number;
}

/** The rows of a CSV file, with quoted fields and line breaks inside them. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (body[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') {
      row.push(field.replace(/\r$/, ''));
      field = '';
      if (c === '\n') {
        rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (field || row.length > 0) rows.push([...row, field.replace(/\r$/, '')]);
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** "3/09/2029" as a day. Null: not one. */
function dayOf(text: string): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const day = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  return day.getUTCDate() === Number(m[1]) && day.getUTCMonth() === Number(m[2]) - 1 ? day : null;
}

/** A figure in kW or kWh, in W or Wh. Null: none, or not one that can be. */
function units(text: string, least: number, most: number): number | null {
  const n = Math.round(Number(/^\s*(\d+(?:\.\d+)?)/.exec(text)?.[1] ?? Number.NaN) * 1000);
  return n >= least && n <= most ? n : null;
}

/**
 * The rated power a panel's model number states, in W. The list has no column for it. A number with a
 * W behind it says so; otherwise it is a number of three digits from 200 to 800 that five goes into,
 * and the last of them, as the size of the cells comes first ("HSN-210R-B108DS500"), or the end of a
 * longer one ("ENSP48NDG3440BF"). Null: it states none.
 */
export function panelWattsIn(model: string): number | null {
  const text = withoutStandard(model);
  const said = /(?<!\d)(\d{2,3})\s?Wp?(?![\p{L}\p{N}])/iu.exec(text);
  if (said) return Number(said[1]);
  const likely = (n: number): boolean => n >= 200 && n <= 800 && n % 5 === 0;
  const numbersOf = (part: string): number[] => [...part.matchAll(/(?<!\d)\d{3}(?!\d)/g)].map((m) => Number(m[0])).filter(likely);
  const outside = text.replace(/\([^()]*\)/g, ' ');
  return (
    numbersOf(outside).at(-1) ??
    [...outside.matchAll(/\d{4,}/g)].map((m) => Number(m[0].slice(-3))).filter(likely).at(-1) ??
    numbersOf(text).at(-1) ??
    null
  );
}

const MAX_NAME = 120;
const tidy = (text: string): string => text.normalize('NFKC').replace(/\s+/g, ' ').trim();

/**
 * What a listed product is called: the brand and the model number. A number that says nothing by
 * itself ("1707000-10 kVA") has the product line before it.
 */
function listedName(brand: string, series: string, model: string): string {
  const line = /^\d/.test(model) && series && !lineKey(model).includes(lineKey(series)) ? `${series} ${model}` : model;
  return (lineKey(line).includes(lineKey(brand)) ? line : `${brand} ${line}`).slice(0, MAX_NAME).trim();
}

/**
 * Reads one of the official lists, whichever it is: its columns say. Only products whose approval
 * holds on `today` are taken, each once: one that was approved again, or by a second standard, stands
 * there more than once. Null: the text is none of the lists.
 */
export function readOfficialList(text: string, today: Date): OfficialList | null {
  const [head = [], ...rows] = readCsv(text);
  const column = (...words: string[]): number => head.findIndex((h) => words.every((w) => h.toLowerCase().includes(w)));
  const at = {
    maker: Math.max(column('manufacturer'), column('licensee')),
    brand: column('brand name'),
    series: column('series'),
    model: column('model number'),
    until: column('expiry date'),
    power: column('ac power'),
    nominal: column('nominal battery capacity'),
    usable: column('usable capacity'),
  };
  if (at.maker < 0 || at.model < 0 || at.until < 0) return null;
  const kind: ListedKind | null = at.nominal >= 0 ? 'BATTERY' : at.power >= 0 ? 'INVERTER' : column('licensee') >= 0 ? 'PANEL' : null;
  if (!kind) return null;
  const models = new Map<string, ListedModel>();
  for (const row of rows) {
    const cell = (i: number): string => (i < 0 ? '' : tidy(row[i] ?? ''));
    const model = withoutStandard(cell(at.model));
    const modelKey = modelKeyOf(model);
    const approvedUntil = dayOf(cell(at.until));
    if (!modelKey || !approvedUntil || approvedUntil < today) continue;
    const maker = cell(at.maker);
    // Two companies may hold an approval for the same product, and one brand is written in several ways.
    const brand = brandOf(cell(at.brand) || maker);
    const key = `${kind}|${squeeze(brand)}|${modelKey}`;
    const before = models.get(key);
    if (before && before.approvedUntil >= approvedUntil) continue;
    const series = cell(at.series).slice(0, MAX_NAME);
    models.set(key, {
      key,
      category: kind,
      brand,
      maker: maker.slice(0, MAX_NAME),
      series,
      model: model.slice(0, MAX_NAME),
      modelKey,
      name: listedName(brand, series, model),
      watts: kind === 'PANEL' ? panelWattsIn(model) : kind === 'INVERTER' ? units(cell(at.power), 1, MAX_INVERTER_WATTS) : null,
      usableWh: kind === 'BATTERY' ? units(cell(at.usable), MIN_BATTERY_WH, MAX_BATTERY_WH) : null,
      nominalWh: kind === 'BATTERY' ? units(cell(at.nominal), MIN_BATTERY_WH, MAX_BATTERY_WH) : null,
      approvedUntil,
    });
  }
  return { kind, models: [...models.values()], rows: rows.length };
}

/**
 * A battery with an inverter in it stands on both lists, and is one thing on a shelf: the battery,
 * which learns what the inverter gives. Returns the batteries with that, and the inverters that are
 * things of their own.
 */
export function joinAllInOnes<B extends Pick<ListedModel, 'modelKey' | 'brand' | 'watts' | 'approvedUntil'>>(batteries: readonly B[], inverters: readonly ListedModel[]): { batteries: B[]; inverters: ListedModel[] } {
  const byModel = new Map<string, number[]>();
  batteries.forEach((b, i) => byModel.set(b.modelKey, [...(byModel.get(b.modelKey) ?? []), i]));
  const joined = [...batteries];
  const own = inverters.filter((inverter) => {
    const same = byModel.get(inverter.modelKey) ?? [];
    const found = same.length === 1 ? same : same.filter((i) => batteries[i]!.brand === inverter.brand);
    if (found.length !== 1) return true;
    const battery = joined[found[0]!]!;
    joined[found[0]!] = { ...battery, watts: inverter.watts, approvedUntil: battery.approvedUntil < inverter.approvedUntil ? battery.approvedUntil : inverter.approvedUntil };
    return false;
  });
  return { batteries: joined, inverters: own };
}

/** How large an entry is, in one or two figures: a panel's power, an inverter's, what a battery can give and the inverter in it. Null: not on record. */
export function sizeWords(e: { category: string; watts: number | null; usableWh: number | null; nominalWh: number | null }): string | null {
  if (e.category === 'PANEL') return e.watts === null ? null : `${e.watts} W`;
  const inverter = e.watts === null ? '' : formatKw(e.watts);
  return [formatKwh(e.usableWh ?? e.nominalWh), inverter].filter(Boolean).join(' · ') || null;
}

// ---------------------------------------------------------------------------
// Names from Pylon
// ---------------------------------------------------------------------------

/** What Pylon puts before a name and behind it, which the kind, the sizes and the approval of an entry say already. */
const KIND_BEFORE = /^(?:solar panels?|solar modules?|inverters?|battery storage|batteries|battery|energy storage)\s+(?=\S+\s+\S)/i;
const SIZE_BEHIND = /\s*\((?=[^()]*\d)[^()]*(?:kWh|\d\s?k?Wp?)\b[^()]*\)\s*$/i;

/** A component's name in Pylon as the catalogue keeps it: "Solar Panel JA Solar JAM54D41-465/LR (IEC 61215-2021) (465W)" is "JA Solar JAM54D41-465/LR". */
export function tidyComponentName(name: string): string {
  let rest = tidy(name).replace(KIND_BEFORE, '');
  for (;;) {
    const next = withoutStandard(rest).replace(SIZE_BEHIND, '').trim();
    if (next === rest || !next) return rest;
    rest = next;
  }
}

/** Whether an entry of this kind can be that listed product: kinds have to agree, save that a battery may be looked for as the inverter in it. */
export const kindsAgree = (entry: EquipmentCategory | string, listed: ListedKind): boolean => entry === listed || entry === 'OTHER' || (entry === 'INVERTER' && listed === 'BATTERY');
