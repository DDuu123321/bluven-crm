// The two pages that are opened without signing in: the customer's page of their order, and the
// sheet an electrician has of one visit. What each of them says and shows is settled here, so that
// neither shows more than it should: no supplier, cost or internal note on the customer's page, and
// no price at all on the electrician's. Pure functions, safe for browser code. The customer's page
// is in English, like every letter to a customer.
import { formatCents, formatDateOnly } from './format';
import type { CaStatus, DeliveryState } from './operations';

export const PAGE_KINDS = ['CUSTOMER', 'ELECTRICIAN'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** As whom the timeline and the log name somebody who says something on their page. */
export const PAGE_ACTOR: Record<PageKind, string> = { CUSTOMER: 'The customer, on their page', ELECTRICIAN: 'The electrician, on their page' };

/** The part of a page's address that cannot be guessed: 24 random bytes. */
export const PAGE_TOKEN = /^[A-Za-z0-9_-]{32}$/;

/** How long the electrician's sheet still opens once its visit is over. It shows where somebody lives. */
export const SHEET_DAYS_AFTER = 14;

// ---------------------------------------------------------------------------
// The files each page shows
// ---------------------------------------------------------------------------

/** The folders a customer finds on their page unless somebody decides otherwise for a file. */
export const CUSTOMER_DOC_TYPES: readonly string[] = ['signed_contract', 'invoice', 'compliance_certificate'];
/** The folders an electrician finds on their sheet unless somebody decides otherwise for a file. */
export const ELECTRICIAN_DOC_TYPES: readonly string[] = ['install_location', 'meter_box', 'additional_photos', 'approvals'];

export const shownToCustomer = (doc: { forCustomer: boolean | null; typeKey: string }): boolean => doc.forCustomer ?? CUSTOMER_DOC_TYPES.includes(doc.typeKey);
export const shownToElectrician = (doc: { forElectrician: boolean | null; typeKey: string }): boolean => doc.forElectrician ?? ELECTRICIAN_DOC_TYPES.includes(doc.typeKey);

/** What the customer should have in hand once the system is theirs, as the handover manual asks for. */
export interface PackFacts {
  /** The installation is done: before that nothing of this can be there. */
  installed: boolean;
  certificate: boolean;
  /** Every inverter, battery and panel lot has its serial numbers on record. */
  serials: boolean;
  /** The models at the address that lack one of the makers' papers, by kind of paper. */
  without: { manual: readonly string[]; warranty: readonly string[]; disposal: readonly string[] };
  /** Photos of the finished installation are shown to the customer. */
  photos: boolean;
  invoice: boolean;
}
export const PACK_PARTS = ['certificate', 'manual', 'warranty', 'disposal', 'serials', 'photos', 'invoice'] as const;
export type PackPart = (typeof PACK_PARTS)[number];
export const PACK_PART_LABEL: Record<PackPart, string> = {
  certificate: 'Certificate of compliance',
  manual: 'Operating instructions of the equipment',
  warranty: 'Warranty conditions of the makers',
  disposal: 'Disposal and expected life',
  serials: 'Serial numbers',
  photos: 'Photos of the finished installation',
  invoice: 'Tax invoice',
};

/** Which papers of the handover are there, and which models still lack one. */
export function handoverPack(f: PackFacts): { part: PackPart; there: boolean; lacking: readonly string[] }[] {
  return PACK_PARTS.map((part) => {
    const lacking = part === 'manual' || part === 'warranty' || part === 'disposal' ? f.without[part] : [];
    const there = part === 'manual' || part === 'warranty' || part === 'disposal' ? f.installed && lacking.length === 0 : f[part];
    return { part, there, lacking };
  });
}

// ---------------------------------------------------------------------------
// How far an order is, in words for the customer
// ---------------------------------------------------------------------------

export const CUSTOMER_STEPS = ['ORDER', 'APPROVAL', 'EQUIPMENT', 'DAY', 'INSTALLED', 'PAPERS', 'BALANCE'] as const;
export type CustomerStepKey = (typeof CUSTOMER_STEPS)[number];
export interface CustomerStep {
  key: CustomerStepKey;
  title: string;
  /** One sentence on where it stands. */
  text: string;
  /** DONE, what is going on now, or what comes later. */
  state: 'DONE' | 'NOW' | 'LATER';
}

export interface CustomerFacts {
  /** The day the deposit came in. Null: not on record. */
  depositOn: Date | null;
  connection: { state: CaStatus; network: string; appliedOn: Date | null; approvedOn: Date | null };
  equipment: { state: DeliveryState; eta: Date | null; on: Date | null; pickedUp: boolean; /** Everything the job needs is at hand. */ ready: boolean };
  day: { on: Date | null; agreed: boolean; /** They asked for another one. */ otherAsked: boolean };
  installedOn: Date | null;
  switchedOn: Date | null;
  certificate: boolean;
  balance: { openCents: number | null; dueOn: Date | null; paid: boolean };
}

/** The steps of an order from the deposit on, each with one sentence. What never applies to it is left out. */
export function customerSteps(f: CustomerFacts): CustomerStep[] {
  const done = !!f.installedOn;
  const steps: CustomerStep[] = [{ key: 'ORDER', title: 'Your order', text: [f.depositOn ? `We received your deposit on ${formatDateOnly(f.depositOn)}.` : '', done && f.depositOn ? '' : 'Your order is with our operations team.'].filter(Boolean).join(' '), state: 'DONE' }];

  const { state, network, appliedOn, approvedOn } = f.connection;
  const who = network.trim() || 'your electricity network';
  if (state !== 'NOT_REQUIRED') {
    const text =
      state === 'APPROVED'
        ? `The connection of your system is approved${approvedOn ? ` since ${formatDateOnly(approvedOn)}` : ''}.`
        : state === 'APPLIED'
          ? `We applied to ${who}${appliedOn ? ` on ${formatDateOnly(appliedOn)}` : ''} for approval to connect your system, and are waiting for the answer.`
          : done
            ? `We are settling the approval to connect your system with ${who}.`
            : `We are getting the application to ${who} ready: connecting your system needs their approval.`;
    steps.push({ key: 'APPROVAL', title: 'Connection approval', text, state: state === 'APPROVED' ? 'DONE' : 'NOW' });
  }

  const e = f.equipment;
  const brought = 'Your installer brings the equipment on the day.';
  const there = done || e.state === 'DELIVERED' || (e.ready && (e.state === 'PICKUP' || e.state === 'NOTHING'));
  const equipment = done
    ? 'Your equipment is installed.'
    : e.state === 'DELIVERED' && !e.pickedUp
      ? `Your equipment was delivered${e.on ? ` on ${formatDateOnly(e.on)}` : ''}.`
      : there
        ? `Your equipment is ready. ${brought}`
        : e.state === 'PLANNED' && e.ready
          ? `Your equipment is ready, and is brought to you on ${formatDateOnly(e.eta!)}.`
          : e.ready
            ? 'Your equipment is ready. We will let you know when it is brought to you.'
            : 'We are getting your equipment together.';
  steps.push({ key: 'EQUIPMENT', title: 'Your equipment', text: equipment, state: there ? 'DONE' : 'NOW' });

  const day = f.day;
  if (!done) {
    const text = !day.on
      ? 'We book your installer as soon as everything is ready, and tell you the day.'
      : day.otherAsked
        ? `It is booked for ${formatDateOnly(day.on)}. You asked for another day, and we will get back to you about it.`
        : day.agreed
          ? `It is booked for ${formatDateOnly(day.on)}, and you have agreed to the day.`
          : `It is booked for ${formatDateOnly(day.on)}. Please tell us on this page whether the day suits you.`;
    steps.push({ key: 'DAY', title: 'The day of your installation', text, state: day.on ? 'NOW' : 'LATER' });
  }
  steps.push({
    key: 'INSTALLED',
    title: 'Installation',
    text: done ? `Your system was installed${f.switchedOn ? `, and has been switched on since ${formatDateOnly(f.switchedOn)}` : ` on ${formatDateOnly(f.installedOn!)}`}.` : 'We install your system and switch it on.',
    state: done ? 'DONE' : 'LATER',
  });
  steps.push({
    key: 'PAPERS',
    title: 'Certificate of compliance',
    text: f.certificate ? 'Your certificate is ready. You find it below.' : done ? 'We put it here as soon as it is issued.' : 'It is issued after the installation, and you find it here.',
    state: f.certificate ? 'DONE' : done ? 'NOW' : 'LATER',
  });
  const b = f.balance;
  const owed = b.openCents !== null && b.openCents > 0 ? `The remaining ${formatCents(b.openCents)}` : 'The remaining balance';
  steps.push({
    key: 'BALANCE',
    title: 'Balance',
    text: b.paid ? 'Your system is paid in full. Thank you.' : done ? `${owed} is due${b.dueOn ? ` by ${formatDateOnly(b.dueOn)}` : ' now'}. How to pay it is at the top of this page.` : `${owed} is due once your system is installed.`,
    state: b.paid ? 'DONE' : done ? 'NOW' : 'LATER',
  });
  return steps;
}

// ---------------------------------------------------------------------------
// What the electrician reads about the connection
// ---------------------------------------------------------------------------

/** Whether the system may be connected, in words for the electrician. */
export function connectionWords(c: { state: CaStatus; network: string; reference: string; approvedOn: Date | null }): { ok: boolean; text: string } {
  const at = [c.network.trim(), c.reference.trim() ? `number ${c.reference.trim()}` : ''].filter(Boolean).join(', ');
  switch (c.state) {
    case 'APPROVED':
      return { ok: true, text: ['Approved', c.approvedOn ? `on ${formatDateOnly(c.approvedOn)}` : '', at ? `(${at})` : ''].filter(Boolean).join(' ') };
    case 'NOT_REQUIRED':
      return { ok: true, text: 'No approval is needed' };
    case 'APPLIED':
      return { ok: false, text: `Applied for, and not approved yet${at ? ` (${at})` : ''}` };
    default:
      return { ok: false, text: 'Not applied for yet' };
  }
}
