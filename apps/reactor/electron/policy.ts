/**
 * Window and link rules of the shell. Pure, so a test can hold them.
 */

/**
 * Only `https://github.com/...` loads in the pane or opens in the default browser.
 * @req FR:reactor/app/host.bridge.external
 * @req FR:reactor/app/host.bridge.open
 */
export function allowedExternal(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'github.com' && u.username === '' && u.port === ''; } catch { return false; }
}

/**
 * The page may call the bridge only from the window's own origin.
 * @req FR:reactor/app/pane.bridge
 */
export const trustedSender = (senderUrl: string, origin: string): boolean => !!origin && allowedNavigation(senderUrl, origin);

/**
 * The one permission the board page has: to write the clipboard, for its Copy buttons and Copy link.
 * @req FR:reactor/app/host.isolation.permission
 */
export const allowedPermission = (permission: string, url: string, origin: string): boolean => permission === 'clipboard-sanitized-write' && trustedSender(url, origin);

/**
 * A `claude://` address opens in its handler app.
 * @req FR:reactor/app/host.bridge.agent
 */
export function allowedAgent(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  try { return new URL(url).protocol === 'claude:'; } catch { return false; }
}

/**
 * Navigation stays on the host's own origin.
 * @req FR:reactor/app/host.navigate
 */
export function allowedNavigation(url: string, origin: string): boolean {
  try { return new URL(url).origin === new URL(origin).origin; } catch { return false; }
}

/**
 * The dock badge: the number in the window title `Reactor (n need you)`; any other title is zero.
 * @req FR:reactor/app/host.badge
 * @req FR:reactor/app/host.badge.zero
 */
export function badgeOf(title: string): number {
  const n = /^Reactor \((\d+) need you\)$/.exec(title);
  return n ? Number(n[1]) : 0;
}

/**
 * @req FR:reactor/app/host.isolation
 * @req FR:reactor/app/host.isolation.context
 * @req FR:reactor/app/host.isolation.node
 * @req FR:reactor/app/host.isolation.sandbox
 */
export const windowPrefs = (preload: string) => ({ preload, contextIsolation: true, nodeIntegration: false, sandbox: true });
