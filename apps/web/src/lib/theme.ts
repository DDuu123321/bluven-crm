// Light or dark. Each person picks it in their menu; the choice is kept in a cookie on their own
// browser, so the server renders the page in the right colours from the first paint.

export const THEME_COOKIE = 'theme';

export const THEME_PREFS = ['light', 'dark', 'system'] as const;
export type ThemePref = (typeof THEME_PREFS)[number];

export function parseThemePref(value: string | undefined): ThemePref {
  return (THEME_PREFS as readonly string[]).includes(value ?? '') ? (value as ThemePref) : 'light';
}

/**
 * Runs in the page head before anything is drawn. With "system" it follows the computer's setting,
 * and keeps following it if that changes while the page is open.
 */
export const THEME_SCRIPT = `(function(){var d=document.documentElement,m=window.matchMedia('(prefers-color-scheme: dark)');function a(){if(d.dataset.themePref==='system')d.dataset.theme=m.matches?'dark':'light'}a();m.addEventListener('change',a)})();`;
