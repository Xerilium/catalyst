/**
 * Window and link rules of the shell. Pure, so a test can hold them.
 */

/**
 * Only `https://github.com/...` leaves the app.
 * @req FR:reactor/app/host.bridge.allow
 */
export function allowedExternal(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'github.com' && u.username === '' && u.port === ''; } catch { return false; }
}

/**
 * Navigation stays on the host's own origin.
 * @req FR:reactor/app/host.navigate
 */
export function allowedNavigation(url: string, origin: string): boolean {
  try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
}

/**
 * The dock badge: the one number a page title ends in, as in `Reactor (4)`; none is zero.
 * @req FR:reactor/app/host.badge
 * @req FR:reactor/app/host.badge.zero
 */
export function badgeOf(title: string): number {
  const n = /\((\d+)\)\s*$/.exec(title);
  return n ? Number(n[1]) : 0;
}

/**
 * @req FR:reactor/app/host.isolation
 * @req FR:reactor/app/host.isolation.context
 * @req FR:reactor/app/host.isolation.node
 * @req FR:reactor/app/host.isolation.sandbox
 */
export const windowPrefs = (preload: string) => ({ preload, contextIsolation: true, nodeIntegration: false, sandbox: true });
