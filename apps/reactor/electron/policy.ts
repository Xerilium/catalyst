/**
 * Window and link rules of the shell. Pure, so a test can hold them.
 */

/**
 * Only `https://github.com/...` leaves the app.
 * @req FR:reactor/app/open.bridge.allow
 */
export function allowedExternal(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'github.com' && u.username === '' && u.port === ''; } catch { return false; }
}

/**
 * Navigation stays on the host's own origin.
 * @req FR:reactor/app/open.navigate
 */
export function allowedNavigation(url: string, origin: string): boolean {
  try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
}

/**
 * The dock badge: the one number a page title ends in, as in `Reactor (4)`; none is zero.
 * @req FR:reactor/app/open.badge
 */
export function badgeOf(title: string): number {
  const n = /\((\d+)\)\s*$/.exec(title);
  return n ? Number(n[1]) : 0;
}

/**
 * @req FR:reactor/app/open.isolation
 */
export const windowPrefs = (preload: string) => ({ preload, contextIsolation: true, nodeIntegration: false, sandbox: true });
