// An address as somebody else wrote it, taken apart into the fields of a property: the one line an
// electricity bill prints, or the parts a design tool has. Pure functions, safe for browser code.
import { AU_STATES } from './lead';
import { sameCustomerProperty } from './normalize';

export interface SiteAddress {
  line1: string;
  line2: string;
  suburb: string;
  /** The short form: "WA". */
  state: string;
  postcode: string;
}

const STATE_OF: Readonly<Record<string, string>> = {
  'new south wales': 'NSW',
  victoria: 'VIC',
  queensland: 'QLD',
  'south australia': 'SA',
  'western australia': 'WA',
  tasmania: 'TAS',
  'australian capital territory': 'ACT',
  'northern territory': 'NT',
};

/** "Western Australia" and "wa" are WA. Empty for anything that is not a state. */
export function stateCode(text: string): string {
  const s = text.trim().replace(/\s+/g, ' ');
  return (AU_STATES as readonly string[]).find((code) => code === s.toUpperCase()) ?? STATE_OF[s.toLowerCase()] ?? '';
}

/** The words a street's name ends in, in full and as they are shortened. */
const STREET_TYPES = new Set(
  (
    'street st str road rd avenue ave av drive dr drv court ct crt place pl crescent cres cr parade pde highway hwy lane ln terrace tce ter ' +
    'boulevard blvd bvd close cl circuit cct crct grove gr gve square sq esplanade esp promenade prom way wy walk wlk loop lp mews ms rise ridge ' +
    'view vista vsta gardens gdns green grn heights hts link lnk pass path pkwy parkway quay qy retreat rtt approach app arcade arc bend bnd chase ' +
    'circle cir cove crossing crossway elbow freeway gate glade glen lookout nook outlook pocket pkt place ramble roundabout row run stroll ' +
    'track trk trail trl turn vale wynd wharf crest corner cnr entrance ent edge fairway mall meander strand top'
  ).split(' '),
);
const TAKES_NO_NAME = new Set(['the']);
const DIRECTIONS = new Set(['north', 'south', 'east', 'west', 'n', 's', 'e', 'w']);

/** "SAMPLE WAY" as a person writes it. Text that has small letters already stays as it is. */
function readable(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (/\p{Ll}/u.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s/,'’-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
    .replace(/\bMc(\p{Ll})/gu, (_, letter: string) => `Mc${letter.toUpperCase()}`)
    .replace(/['’]S\b/g, (m) => m.toLowerCase())
    .replace(/(\d)([a-z])\b/g, (_, digit: string, letter: string) => digit + letter.toUpperCase());
}

/** Where the street ends and the suburb begins, for "12 SAMPLE WAY WATTLE VALE". Null when it cannot be told. */
function splitStreet(words: readonly string[]): number | null {
  const bare = words.map((w) => w.toLowerCase().replace(/[.,]/g, ''));
  const number = bare.findIndex((w) => /\d/.test(w) && !/^(unit|u|flat|shop|lot|level|suite)$/.test(w));
  if (number < 0) return null;
  // The last word with a number in it that stands before the name: "UNIT 3 12 SMITH ST".
  let start = number;
  while (start + 1 < bare.length && /\d/.test(bare[start + 1]!)) start += 1;
  for (let i = start + 1; i < bare.length; i++) {
    if (!STREET_TYPES.has(bare[i]!)) continue;
    // The word right after the number belongs to the name: "12 ST GEORGES TCE", "5 THE AVENUE".
    if (i === start + 1) continue;
    let end = i;
    // "KINGS COURT ROAD": the last of them is the type. "SMITH ST ST KILDA": the second "ST" is a saint.
    while (end + 1 < bare.length && STREET_TYPES.has(bare[end + 1]!) && !(bare[end + 1] === 'st' && end + 2 < bare.length)) end += 1;
    if (TAKES_NO_NAME.has(bare[end - 1]!) && end - 1 !== start + 1) continue;
    // "PACIFIC HWY NORTH" is the street; in "PACIFIC HWY NORTH SYDNEY" the rest is the suburb.
    if (end + 1 === bare.length - 1 && DIRECTIONS.has(bare[end + 1]!)) end += 1;
    return end + 1;
  }
  return null;
}

/**
 * An address on one line, in its parts: "12 SAMPLE WAY WATTLE VALE WA 6199" and "3/12 Smith
 * Street, Fitzroy, VIC 3065" alike. What cannot be told apart stays in the street line, and the
 * suburb is empty then. Null for a line without a street number, or with neither state nor
 * postcode: that is not an address a job can be booked at.
 */
export function readAddress(text: string): SiteAddress | null {
  let rest = text.replace(/\s+/g, ' ').replace(/[\s,.]*(?:\baustralia\b|\bAU\b)[\s,.]*$/i, '').trim();
  let postcode = '';
  let state = '';
  const states = `${AU_STATES.join('|')}|${Object.keys(STATE_OF).join('|')}`;
  // "WA 6199", "2150 NSW", a state without a postcode, and a postcode without a state.
  const tails: [form: RegExp, state: number, postcode: number][] = [
    [new RegExp(`[\\s,]+(${states})\\.?[\\s,]+(\\d{4})$`, 'i'), 1, 2],
    [new RegExp(`[\\s,]+(\\d{4})[\\s,]+(${states})$`, 'i'), 2, 1],
    [new RegExp(`[\\s,]+(${states})$`, 'i'), 1, 0],
    [/[\s,]+(\d{4})$/, 0, 1],
  ];
  for (const [form, s, p] of tails) {
    const m = form.exec(rest);
    if (!m) continue;
    state = s ? stateCode(m[s]!) : '';
    postcode = p ? m[p]! : '';
    rest = rest.slice(0, m.index);
    break;
  }
  rest = rest.replace(/[\s,]+$/, '').trim();
  if ((!state && !postcode) || !/\d/.test(rest)) return null;
  const parts = rest.split(',').map((p) => p.trim()).filter(Boolean);
  let line1 = rest;
  let suburb = '';
  const last = parts[parts.length - 1]!;
  if (parts.length > 1 && !/\d/.test(last)) {
    suburb = last;
    line1 = parts.slice(0, -1).join(', ');
  } else {
    // The unit may be set off by a comma, and the street and the suburb not.
    const words = last.split(' ');
    const cut = splitStreet(words);
    if (cut !== null && cut < words.length) {
      suburb = words.slice(cut).join(' ');
      line1 = [...parts.slice(0, -1), words.slice(0, cut).join(' ')].join(', ');
    }
  }
  return { line1: readable(line1), line2: '', suburb: readable(suburb), state, postcode };
}

/** The stored parts of an address, or null where there are none. */
export function siteAddressOf(value: unknown): SiteAddress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const text = (key: string, most: number) => (typeof o[key] === 'string' ? (o[key] as string).replace(/\s+/g, ' ').trim().slice(0, most) : '');
  const address: SiteAddress = { line1: text('line1', 200), line2: text('line2', 200), suburb: text('suburb', 100), state: stateCode(text('state', 60)), postcode: /^\d{4}$/.test(text('postcode', 10)) ? text('postcode', 10) : '' };
  return address.line1 ? address : null;
}

/** Everything a job can be booked with: the street with its number, the suburb, the state and the postcode. */
export const addressIsWhole = (a: SiteAddress): boolean => /\d/.test(a.line1) && !!a.suburb && !!a.state && !!a.postcode;

/** What a property has, in the same parts. */
export const addressOfProperty = (p: { addressLine1: string; addressLine2: string; suburb: string; state: string; postcode: string }): SiteAddress => ({ line1: p.addressLine1, line2: p.addressLine2, suburb: p.suburb, state: p.state, postcode: p.postcode });
export const propertyAddress = (a: SiteAddress) => ({ addressLine1: a.line1, addressLine2: a.line2, suburb: a.suburb, state: a.state, postcode: a.postcode });

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * How an address read somewhere stands to what the property has. SAME: it says nothing new. FILLS:
 * the property has no complete address yet, and what it has agrees. DIFFERS: it is another address.
 */
export function addressStanding(found: SiteAddress, has: SiteAddress): 'SAME' | 'FILLS' | 'DIFFERS' {
  const agree = (['state', 'postcode'] as const).every((f) => !found[f] || !has[f] || same(found[f], has[f]));
  if (!has.line1.trim()) return agree && (!has.suburb || !found.suburb || same(found.suburb, has.suburb)) ? 'FILLS' : 'DIFFERS';
  const street = sameCustomerProperty({ line1: found.line1, suburb: found.suburb, postcode: found.postcode }, { line1: has.line1, suburb: has.suburb, postcode: has.postcode });
  if (!street || !agree) return 'DIFFERS';
  return (['suburb', 'state', 'postcode'] as const).some((f) => !has[f] && found[f]) ? 'FILLS' : 'SAME';
}

/** The address with what it does not say taken from what the property has: a bill that prints no state, a property that knows the postcode. */
export const completedFrom = (found: SiteAddress, has: SiteAddress): SiteAddress => ({ ...found, line2: found.line2 || (has.line1 && same(found.line1, has.line1) ? has.line2 : ''), suburb: found.suburb || has.suburb, state: found.state || has.state, postcode: found.postcode || has.postcode });
