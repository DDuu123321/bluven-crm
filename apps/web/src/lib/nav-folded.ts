// The groups of the menu at the side that somebody folded away, kept in a cookie on their own
// browser so that the menu comes up the way they left it.

export const NAV_FOLDED_COOKIE = 'navfolded';

/** The keys of the groups a menu can have. Anything else in the cookie is left out. */
export const NAV_GROUPS = ['sales', 'finance', 'ops', 'stock', 'care', 'admin'] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

/** What the cookie says when somebody has opened every group. An empty cookie could not be told from none. */
const NONE = 'none';

/**
 * Which groups are folded. Until somebody folds or opens a group themselves, every group is open
 * but one: the settings, which are needed rarely and are the longest group, are folded for whoever
 * has other work in the menu. The cookie holds the keys with dots between them, such as
 * `finance.admin`.
 */
export function foldedFrom(cookie: string | undefined, groups: readonly NavGroup[]): NavGroup[] {
  if (cookie === undefined || cookie === '') return groups.includes('admin') && groups.length > 1 ? ['admin'] : [];
  const kept = cookie.split('.');
  return NAV_GROUPS.filter((key) => kept.includes(key) && groups.includes(key));
}

export const foldedCookie = (folded: readonly NavGroup[]): string => NAV_GROUPS.filter((key) => folded.includes(key)).join('.') || NONE;
