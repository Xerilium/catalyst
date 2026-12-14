/**
 * Rules of the PR pane. Pure, so a test can hold them without Electron.
 */
import type { PaneCommand, PaneNotice } from '@xerilium/catalyst-ui';
import { allowedExternal } from './policy';

/** The pane's own cookie jar, apart from the board window. @req FR:reactor/app/pane.session */
export const PANE_PARTITION = 'persist:github';

/**
 * The pane has no preload and no Node; the sandbox and context isolation are on.
 * @req FR:reactor/app/pane.secure.isolation
 * @req FR:reactor/app/pane.session.keep
 */
export const paneWebPrefs = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: PANE_PARTITION } as const;

/**
 * Navigation, redirect, and frame navigation stay on `https://github.com/`.
 * @req FR:reactor/app/pane.secure.allow
 */
export const paneNavAllowed = (url: unknown): boolean => allowedExternal(url);

/**
 * A request may load when it is secure. A frame may load only from GitHub, so an asset host never navigates.
 * @req FR:reactor/app/pane.secure.sub
 * @req FR:reactor/app/pane.secure.allow
 * @req FR:reactor/app/pane.secure.http
 */
export function paneRequestAllowed(url: string, type: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (type === 'mainFrame' || type === 'subFrame') return paneNavAllowed(url);
  return ['https:', 'wss:', 'data:', 'blob:', 'about:'].includes(u.protocol);
}

/**
 * A GitHub window request loads in the pane; every other is denied.
 * @req FR:reactor/app/pane.secure.popup
 */
export const paneWindowOpen = (url: string): 'pane' | 'deny' => (paneNavAllowed(url) ? 'pane' : 'deny');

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
 * A GitHub sign-in address needs the owner to sign in.
 * @req FR:reactor/app/pane.notice
 */
export function noticeFor(url: string): PaneNotice | undefined {
  try { const u = new URL(url); if (u.hostname === 'github.com' && /^\/(login|session)(\/|$)/.test(u.pathname)) return { kind: 'signin' }; } catch { /* not an address */ }
  return undefined;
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
 * The commands the page may send; anything else is refused.
 * @req FR:reactor/app/host.bridge.pane
 */
export function parsePaneCommand(c: unknown): PaneCommand | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  switch (o.type) {
    case 'back': case 'forward': case 'reload': case 'stop': case 'close': case 'clear': case 'focus': return { type: o.type };
    case 'zoom': return o.value === 'in' || o.value === 'out' || o.value === 'reset' ? { type: 'zoom', value: o.value } : null;
    case 'find': return typeof o.text === 'string' ? { type: 'find', text: o.text.slice(0, 200), ...(typeof o.forward === 'boolean' ? { forward: o.forward } : {}) } : null;
    case 'bounds': {
      if (o.bounds === null) return { type: 'bounds', bounds: null };
      const bounds = sanitizeBounds(o.bounds);
      return bounds ? { type: 'bounds', bounds } : null;
    }
    default: return null;
  }
}
