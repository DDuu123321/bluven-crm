// Notification kinds: the many machine-readable notification types, grouped into a few plain
// categories people can filter by. Pure, safe for browser code.

export const NOTIFICATION_KINDS = ['leads', 'idle', 'email', 'support', 'deposits', 'handoff', 'tasks', 'documents', 'pylon', 'other'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  leads: 'Leads & assignments',
  idle: 'Idle reminders',
  email: 'Customer e-mail',
  support: 'After-sales',
  deposits: 'Deposits & payments',
  handoff: 'Operations',
  tasks: 'Reminders',
  documents: 'Documents',
  pylon: 'Pylon',
  other: 'Other',
};

export interface NotificationKindRule {
  /** Types that belong to the kind by name. */
  types: readonly string[];
  /** Type prefixes that belong to the kind, so a new type in a family lands in the right place by itself. */
  prefixes: readonly string[];
}

/**
 * Which notification types make up each kind. A name listed here wins over any prefix. Whatever
 * matches nothing is "other", so a type nobody has classified yet never drops out of view.
 */
export const NOTIFICATION_KIND_RULES: Record<Exclude<NotificationKind, 'other'>, NotificationKindRule> = {
  leads: { types: ['order.assigned', 'order.unassigned', 'order.possible_duplicate', 'order.restored'], prefixes: ['pool.', 'lead.', 'intake.'] },
  idle: { types: ['order.idle_owner', 'order.idle_manager', 'order.idle_returned'], prefixes: [] },
  email: { types: [], prefixes: ['mail.'] },
  support: { types: [], prefixes: ['support.'] },
  deposits: { types: ['order.cancelled', 'order.uncancelled'], prefixes: ['deposit.', 'refund.', 'payment.'] },
  handoff: { types: [], prefixes: ['handoff.', 'ops.'] },
  tasks: { types: ['order.hold_ended'], prefixes: ['task.', 'followup.'] },
  documents: { types: [], prefixes: ['retention.', 'bill.'] },
  pylon: { types: [], prefixes: ['pylon.'] },
};

/**
 * What a customer did: wrote, enquired again, signed, paid. Whoever is told about it should not
 * be able to overlook it, so this news stays in front of them until they have looked at it, and
 * it marks the order in the lists. What a colleague or the CRM itself did is not among it.
 */
export const ORDER_NEWS_TYPES = [
  'mail.received',
  'mail.unplaced',
  'lead.duplicate',
  'pylon.signed',
  'pylon.accepted',
  'pylon.signed_other_version',
  'pylon.signed_not_applied',
  'pylon.payment_not_applied',
  'deposit.gateway',
] as const;

/** The same for what customers get in touch about after the sale. It is read on the page of the request, not of an order. */
export const REQUEST_NEWS_TYPES = ['support.new', 'support.message'] as const;

const CUSTOMER_NEWS: ReadonlySet<string> = new Set<string>([...ORDER_NEWS_TYPES, ...REQUEST_NEWS_TYPES]);

/** Whether a notification says that a customer did something. */
export const isCustomerNews = (type: string): boolean => CUSTOMER_NEWS.has(type);

/** What a browser tab has announced, and the moment from which on it announces anything at all. */
export interface Announced {
  /** Milliseconds. What was written before that is in the list, and is not announced by this tab. */
  since: number;
  ids: ReadonlySet<string>;
}

/** A notification is written a moment before it can be read: what it belongs to has to be saved first. */
const WRITTEN_BEFORE_READABLE_MS = 60_000;

/** For a tab that has announced nothing yet: what is unread at that moment is not news to announce. */
export function announcedAtStart(asOf: string, unreadIds: Iterable<string>): { since: number; ids: Set<string> } {
  return { since: Date.parse(asOf) - WRITTEN_BEFORE_READABLE_MS, ids: new Set(unreadIds) };
}

/**
 * Which of the newest unread notifications a tab has yet to announce. Only the newest are listed,
 * so reading one brings an older one into the list. That one has not arrived just now, and is
 * not announced, although the tab has never listed it before.
 */
export function toAnnounce<T extends { id: string; at: string }>(listed: readonly T[], seen: Announced): T[] {
  return listed.filter((item) => !seen.ids.has(item.id) && Date.parse(item.at) > seen.since);
}

const CLASSIFIED = Object.entries(NOTIFICATION_KIND_RULES) as [Exclude<NotificationKind, 'other'>, NotificationKindRule][];

/** The kind a notification type belongs to. */
export function notificationKind(type: string): NotificationKind {
  for (const [kind, rule] of CLASSIFIED) if (rule.types.includes(type)) return kind;
  for (const [kind, rule] of CLASSIFIED) if (rule.prefixes.some((prefix) => type.startsWith(prefix))) return kind;
  return 'other';
}
