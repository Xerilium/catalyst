/**
 * Rules of the PR pane. Pure, so a test can hold them without Electron.
 */
import type { PaneCommand, PaneNotice } from '@xerilium/catalyst-ui';
import { allowedExternal } from './policy';

/** The pane's own cookie jar, apart from the board window. @req FR:reactor/app/pane.session */
export const PANE_PARTITION = 'persist:github';

/**
 * The permissions of the session GitHub shows in: only github.com may write the clipboard, for its copy buttons. Nothing may read it.
 * @req FR:reactor/app/pane.secure.permissions
 */
export function lockPermissions(ses: Pick<Electron.Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>): void {
  const may = (permission: string, url: string) => permission === 'clipboard-sanitized-write' && /^https:\/\/github\.com(\/|$)/.test(url);
  ses.setPermissionRequestHandler((_wc, permission, done, details) => done(may(permission, details.requestingUrl)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => may(permission, origin));
}

/**
 * The pane has no preload and no Node; the sandbox and context isolation are on.
 * @req FR:reactor/app/pane.secure.isolation
 * @req FR:reactor/app/pane.session.keep
 */
export const paneWebPrefs = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: PANE_PARTITION } as const;

const NO_HOSTS: ReadonlySet<string> = new Set();
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** The most sign-in hosts the shell keeps. */
export const MAX_HOSTS = 10;

/** True for a plain DNS name other than `github.com`: no scheme, port, path, or address. */
export const validHost = (h: unknown): h is string => typeof h === 'string' && HOST.test(h.toLowerCase()) && h.toLowerCase() !== 'github.com';

/**
 * Navigation, redirect, and frame navigation stay on `https://github.com/`, plus each sign-in host the owner confirmed.
 * @req FR:reactor/app/pane.secure.allow
 * @req FR:reactor/app/pane.secure.auth
 */
export function paneNavAllowed(url: unknown, extra: ReadonlySet<string> = NO_HOSTS): boolean {
  if (allowedExternal(url)) return true;
  if (typeof url !== 'string' || extra.size === 0) return false;
  try { const u = new URL(url); return u.protocol === 'https:' && extra.has(u.hostname) && u.username === '' && u.port === ''; } catch { return false; }
}

/**
 * A request may load when it is secure. A frame may load only from GitHub, so an asset host never navigates.
 * @req FR:reactor/app/pane.secure.sub
 * @req FR:reactor/app/pane.secure.allow
 * @req FR:reactor/app/pane.secure.http
 */
export function paneRequestAllowed(url: string, type: string, extra: ReadonlySet<string> = NO_HOSTS): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (type === 'mainFrame' || type === 'subFrame') return paneNavAllowed(url, extra);
  return ['https:', 'wss:', 'data:', 'blob:', 'about:'].includes(u.protocol);
}

/**
 * The hidden read view of the agents: each web contents has its own filter. A frame loads only when the owner listed its host; other requests follow the rule of the pane.
 * The pane itself keeps `paneRequestAllowed` unchanged.
 * @req FR:reactor/chat/tori.web.view
 */
export function readRequestAllowed(url: string, type: string, listed: (url: string) => boolean): boolean {
  if (type === 'mainFrame' || type === 'subFrame') return listed(url);
  return paneRequestAllowed(url, type);
}

/** The filters of the hidden read views, by web contents id. */
export const readViews = new Map<number, (url: string) => boolean>();

/**
 * The one request filter of the shared partition: a read view uses its own list, every other web contents keeps the GitHub-only lock.
 * @req FR:reactor/chat/tori.web.view
 */
export function requestAllowed(url: string, type: string, webContentsId: number | undefined, extra: ReadonlySet<string> = NO_HOSTS): boolean {
  const own = webContentsId === undefined ? undefined : readViews.get(webContentsId);
  return own ? readRequestAllowed(url, type, own) : paneRequestAllowed(url, type, extra);
}

/**
 * A GitHub window request loads in the pane; every other is denied.
 * @req FR:reactor/app/pane.secure.popup
 */
export const paneWindowOpen = (url: string, extra: ReadonlySet<string> = NO_HOSTS): 'pane' | 'deny' => (paneNavAllowed(url, extra) ? 'pane' : 'deny');

/** The address without its hash and trailing slash. */
function bare(url: string): string {
  try { const u = new URL(url); u.hash = ''; return u.href.replace(/\/$/, ''); } catch { return ''; }
}

/**
 * The pane keeps its history when it already shows the address.
 * @req FR:reactor/app/pane.load.same
 */
export const sameAddress = (a: string, b: string): boolean => { const x = bare(a); return x !== '' && x === bare(b); };

/**
 * A link to one review moves the pane to it, even on the PR it already shows.
 * @req FR:reactor/followups/facts.review.open
 */
export const jumpsToReview = (from: string, to: string): boolean => /#pullrequestreview-\d+$/.test(to) && from !== to;

/**
 * A GitHub sign-in address needs the owner to sign in.
 * @req FR:reactor/app/pane.notice
 */
export function noticeFor(url: string): PaneNotice | undefined {
  try { const u = new URL(url); if (u.hostname === 'github.com' && /^\/(login|session)(\/|$)/.test(u.pathname)) return { kind: 'signin' }; } catch { /* not an address */ }
  return undefined;
}

/** The path of a PR address: `/owner/repo/pull/n`. */
const PR_PATH = /^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/;

/**
 * A PR address that answers 404 needs a sign-in when no GitHub sign-in cookie exists; with one, the account cannot see the PR.
 * @req FR:reactor/app/pane.notice.signin
 * @req FR:reactor/app/pane.notice.hidden
 */
export function missingNotice(url: string, status: number, signedIn: boolean): PaneNotice | undefined {
  if (status !== 404) return undefined;
  try { const u = new URL(url); if (u.hostname !== 'github.com' || !PR_PATH.test(u.pathname)) return undefined; } catch { return undefined; }
  return signedIn ? { kind: 'hidden' } : { kind: 'signin', missing: true };
}

/**
 * The GitHub sign-in address that returns to a PR.
 * @req FR:reactor/app/pane.notice.signin
 */
export function signinUrl(returnTo: string): string {
  try { const u = new URL(returnTo); if (u.hostname === 'github.com' && u.protocol === 'https:') return `https://github.com/login?return_to=${encodeURIComponent(u.pathname)}`; } catch { /* not an address */ }
  return 'https://github.com/login';
}

/**
 * The page's CSS-pixel rectangle in window pixels: the page zoom scales it.
 * @req FR:reactor/app/pane.bounds.scale
 */
export function scaleBounds(b: { x: number; y: number; width: number; height: number }, zoom: number): { x: number; y: number; width: number; height: number } {
  const f = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return { x: Math.round(b.x * f), y: Math.round(b.y * f), width: Math.round(b.width * f), height: Math.round(b.height * f) };
}

/**
 * The factor from CSS pixels to window pixels, from the window itself: its content width over the CSS width the page reports. The page zoom factor serves only when the page reports none.
 * @req FR:reactor/app/pane.bounds.factor
 */
export function paneFactor(contentWidth: number, cssWidth: number | undefined, zoom: number): number {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (!cssWidth || !(cssWidth >= 100) || !(contentWidth >= 100)) return z;
  const r = contentWidth / cssWidth;
  return r >= 0.2 && r <= 6 ? r : z;
}

const MAX = 20_000;
/** Whole, finite, non-negative bounds; anything else is refused. */
export function sanitizeBounds(b: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!b || typeof b !== 'object') return null;
  const o = b as Record<string, unknown>;
  const n = ['x', 'y', 'width', 'height'].map((k) => o[k]);
  if (!n.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX)) return null;
  const [x, y, width, height] = n.map((v) => Math.round(v as number)) as [number, number, number, number];
  return { x, y, width, height };
}

/**
 * An address the Server tab may load: http or https on this machine, with no sign-in in it.
 * @req FR:reactor/app/pane.server
 */
export function serverAddress(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try { const u = new URL(url); return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.username && !u.password; } catch { return false; }
}
/**
 * Where an open request goes. A local server address opens only beside its PR: as the Server tab, or in the default browser with `external`.
 * A bare local address is refused, so the page cannot open arbitrary local pages.
 * @req FR:reactor/app/pane.server.browser
 */
export function openRoute(url: unknown, options: unknown): 'server' | 'browser' | 'pane' | 'none' {
  const o = options && typeof options === 'object' ? (options as { external?: unknown; server?: unknown }) : {};
  if (o.server !== undefined) return allowedExternal(o.server) && serverAddress(url) ? (o.external === true ? 'browser' : 'server') : 'none';
  if (allowedExternal(url)) return o.external === true ? 'browser' : 'pane';
  return 'none';
}
/**
 * The Microsoft sign-in hosts a server app may reach for its Entra (MSAL) sign-in, by popup, frame, or redirect; no other site.
 * @req FR:reactor/app/pane.server.auth
 */
const AUTH_HOSTS: ReadonlySet<string> = new Set(['login.microsoftonline.com', 'login.microsoft.com', 'login.windows.net', 'login.live.com', 'sts.windows.net']);
export const authHost = (url: unknown): boolean => {
  try { const u = new URL(String(url)); return u.protocol === 'https:' && !u.username && u.port === '' && (AUTH_HOSTS.has(u.hostname) || u.hostname.endsWith('.b2clogin.com') || u.hostname.endsWith('.ciamlogin.com')); } catch { return false; }
};
/** The Server tab stays on the origin of its server, and may go to a Microsoft sign-in host and back. @req FR:reactor/app/pane.server @req FR:reactor/app/pane.server.auth */
export const serverNavAllowed = (url: unknown, origin: string): boolean => { try { return typeof url === 'string' && (new URL(url).origin === origin || authHost(url)); } catch { return false; } };
/**
 * A window the server app opens: a sign-in popup, which MSAL opens blank first, opens as a child window of the same session so the app gets the answer; any other is denied.
 * @req FR:reactor/app/pane.server.auth
 */
export const serverWindowOpen = (url: string, origin: string): 'child' | 'deny' => (url === 'about:blank' || authHost(url) || serverNavAllowed(url, origin) ? 'child' : 'deny');

/**
 * The address the owner types in the Server tab: a path or query is taken from the origin of the server, and a full address must stay on that origin or reach a Microsoft sign-in host.
 * @req FR:reactor/app/pane.server.bar
 */
export function serverTarget(input: string, origin: string): string | undefined {
  try { const u = new URL(input.trim(), origin + '/'); return serverNavAllowed(u.href, origin) ? u.href : undefined; } catch { return undefined; }
}

/**
 * Keys the pane view sends back to the page, because the page cannot see keys inside the pane: Escape, F6, the pane keys with Cmd or Ctrl,
 * and the keys that focus the address bar: Cmd+L, Ctrl+L, and Alt+D.
 * @req FR:reactor/app/pane.toolbar.address.focus
 */
export const forwardedKey = (i: { key: string; meta: boolean; control: boolean; alt?: boolean }): boolean => {
  const mod = i.meta || i.control;
  const k = i.key.toLowerCase();
  return i.key === 'Escape' || i.key === 'F6' || (mod && ['\\', '[', ']'].includes(i.key)) || (mod && !i.alt && k === 'l') || (!!i.alt && !mod && k === 'd');
};

/**
 * The commands the page may send; anything else is refused.
 * @req FR:reactor/app/host.bridge.pane
 */
export function parsePaneCommand(c: unknown): PaneCommand | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  switch (o.type) {
    case 'back': case 'forward': case 'reload': case 'stop': case 'close': case 'clear': case 'focus': return { type: o.type };
    case 'signin': return { type: 'signin' };
    case 'external': case 'copy': return { type: o.type };
    case 'go': return typeof o.url === 'string' && o.url.length <= 2048 ? { type: 'go', url: o.url } : null;
    case 'tab': return o.tab === 'pr' || o.tab === 'server' ? { type: 'tab', tab: o.tab } : null;
    case 'menu': {
      const x = o.x; const y = o.y;
      return typeof x === 'number' && typeof y === 'number' && [x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= MAX) ? { type: 'menu', x: Math.round(x), y: Math.round(y) } : null;
    }
    case 'cover': return typeof o.on === 'boolean' ? { type: 'cover', on: o.on, ...(typeof o.reason === 'string' ? { reason: o.reason.slice(0, 120) } : {}) } : null;
    case 'allow': return validHost(o.host) ? { type: 'allow', host: o.host.toLowerCase() } : null;
    case 'zoom': return o.value === 'in' || o.value === 'out' || o.value === 'reset' ? { type: 'zoom', value: o.value } : null;
    case 'find': return typeof o.text === 'string' ? { type: 'find', text: o.text.slice(0, 200), ...(typeof o.forward === 'boolean' ? { forward: o.forward } : {}) } : null;
    case 'bounds': {
      if (o.bounds === null) return { type: 'bounds', bounds: null };
      const bounds = sanitizeBounds(o.bounds);
      const diag = o.diag && typeof o.diag === 'object' ? Object.fromEntries(Object.entries(o.diag as Record<string, unknown>).filter(([, v]) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))).slice(0, 12)) as Record<string, number | boolean> : undefined;
      const vp = o.viewport as { width?: unknown; height?: unknown } | undefined;
      const viewport = vp && typeof vp.width === 'number' && typeof vp.height === 'number' && vp.width > 0 && vp.height > 0 && vp.width <= MAX && vp.height <= MAX ? { width: Math.round(vp.width), height: Math.round(vp.height) } : undefined;
      return bounds ? { type: 'bounds', bounds, ...(viewport ? { viewport } : {}), ...(diag ? { diag } : {}) } : null;
    }
    default: return null;
  }
}
