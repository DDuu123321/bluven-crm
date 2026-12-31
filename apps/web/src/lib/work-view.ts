// How somebody looks at the workbench: as lists of what to do and what waits, or as a board with
// a column for each milestone. The choice is kept in a cookie on their own browser, so that the
// page comes up the way they left it.

export const WORK_VIEW_COOKIE = 'workview';

export const WORK_VIEWS = ['list', 'board'] as const;
export type WorkView = (typeof WORK_VIEWS)[number];

/** The view asked for in the address wins; without one, the one that was chosen last. */
export function workViewOf(asked: string | undefined, remembered: string | undefined): WorkView {
  const known = (value: string | undefined): WorkView | null => ((WORK_VIEWS as readonly string[]).includes(value ?? '') ? (value as WorkView) : null);
  return known(asked) ?? known(remembered) ?? 'list';
}
