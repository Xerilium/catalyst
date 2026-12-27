import { prRef } from '@xerilium/catalyst-queue/prRef';
/**
 * The PR pane's rules and the shapes the shell and the page share. Pure.
 */

/** Where the pane's page sits in the window, in CSS pixels. */
export interface PaneBounds { x: number; y: number; width: number; height: number }

/** One line above the pane. */
export type PaneNotice = { kind: 'signin'; /** The PR address answered 404 and no GitHub sign-in exists. */ missing?: boolean } | { kind: 'hidden' } | { kind: 'blocked'; host: string } | { kind: 'error' };

/** What the shell reports of the pane. @req FR:reactor/app/host.bridge.state */
export interface PaneState { url: string; title: string; loading: boolean; /** The page of the tab shown: loading from the moment an open or a navigation begins, loaded at the end of the load, failed when it did not load. @req FR:reactor/app/pane.state.load */ load?: 'loading' | 'loaded' | 'failed'; canBack: boolean; canForward: boolean; notice?: PaneNotice; /** Set while a live-test server is open beside its PR: the tab shown, and the server address. @req FR:reactor/app/pane.server */ tabs?: { active: 'pr' | 'server'; server: string }; /** The address the PR view shows, whatever tab is shown. @req FR:reactor/app/pane.server.state */ prUrl?: string; /** The address the Server view shows, while the Server tab exists. */ serverUrl?: string }

/** What the page may ask of the pane. @req FR:reactor/app/host.bridge.pane */
export type PaneCommand =
  | { type: 'back' | 'forward' | 'reload' | 'stop' | 'close' | 'clear' | 'focus' }
  | { type: 'allow'; host: string }
  | { type: 'signin' }
  /** Shows the PR or the Server tab. @req FR:reactor/app/pane.server */
  | { type: 'tab'; tab: 'pr' | 'server' }
  /** Opens the address of the tab shown in the default browser, and copies it. @req FR:reactor/app/pane.tab.actions */
  | { type: 'external' | 'copy' }
  /** Goes to an address typed in the Server tab's bar. @req FR:reactor/app/pane.server.bar */
  | { type: 'go'; url: string }
  /** Opens the native pane menu at a point of the page, in CSS pixels. @req FR:reactor/app/pane.toolbar.menu.native */
  | { type: 'menu'; x: number; y: number }
  | { type: 'zoom'; value: 'in' | 'out' | 'reset' }
  | { type: 'find'; text: string; forward?: boolean }
  /** `diag` is a few numbers of the page layout for the host log (`pane.bounds`); it changes nothing. */
  /** A dialog opens over the pane (on) or closes (off): the shell sends a snapshot and hides the view, because a native view paints above the page. @req FR:reactor/app/pane.cover */
  | { type: 'cover'; on: boolean; /** The selector that matched, for the log. */ reason?: string }
  | { type: 'bounds'; bounds: PaneBounds | null; /** The CSS size of the page, so the shell finds the zoom from the window itself. @req FR:reactor/app/pane.bounds.factor */ viewport?: { width: number; height: number }; diag?: Record<string, number | boolean> };

/** A key pressed while the pane has focus, sent back so the page keeps one key map. */
export interface PaneKeyEvent { type: 'key'; key: string; meta: boolean; ctrl: boolean; shift: boolean }

/** The owner picked Find in page in the native menu. */
export interface PaneFindEvent { type: 'find' }

/** The owner picked Allowed sign-in sites in the native menu. */
export interface PaneSitesEvent { type: 'sites' }

/** The snapshot of the pane the page shows under a dialog, or null once the view is back. @req FR:reactor/app/pane.cover */
export interface PaneCoverEvent { type: 'cover'; image: string | null }
export type PaneEvent = { type: 'state'; state: PaneState } | PaneCoverEvent | PaneKeyEvent | PaneFindEvent | PaneSitesEvent;

/** What a shell with a pane gives the page. */
export interface PaneHost {
  command(c: PaneCommand): void;
  /** Returns the unsubscribe. */
  onState(fn: (e: PaneEvent) => void): () => void;
}

/** The open options: `external` goes to the default browser. */
export interface OpenOptions { external?: boolean; /** Opens the address as the running server of this PR (its url), so the pane keeps the PR header with a PR tab and a Server tab. @req FR:reactor/sweep-driver/gauge.popover.servers */ server?: string; /** Opens the address as a plain page, not as a board PR, so the pane says nothing of the list. @req FR:reactor/board-page/settings.pr.open.plain */ plain?: boolean }

const BOARD_MIN = 640;
const PANE_MIN = 420;
const OVERLAY_BELOW = 1100;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * 48% of the window, between 480 and 760px.
 * @req FR:reactor/app/pane.layout.default
 */
export const defaultPaneWidth = (win: number): number => clamp(Math.round(win * 0.48), 480, 760);

/** The most a pane may take: the board keeps 640px, and the pane stays under 70%. */
const paneMax = (win: number) => Math.max(PANE_MIN, Math.min(win - BOARD_MIN, Math.floor(win * 0.7)));

/**
 * The board and pane split, or the overlay below 1100px. `reserve` is the width the sidebar takes from the split.
 * @req FR:reactor/app/pane.layout.min
 * @req FR:reactor/app/pane.layout.min.pane
 * @req FR:reactor/app/pane.layout.overlay
 */
export function paneLayout(win: number, want?: number, reserve = 0): { mode: 'split' | 'overlay'; width: number } {
  if (win < OVERLAY_BELOW) return { mode: 'overlay', width: Math.min(win, Math.max(PANE_MIN, Math.round(win * 0.85))) };
  return { mode: 'split', width: clamp(want ?? defaultPaneWidth(win - reserve), PANE_MIN, paneMax(win - reserve)) };
}

/**
 * The width after a divider key: arrows move 16px (64 with Shift), Home and End go to the limits.
 * Left makes the pane wider, as the divider moves left.
 * @req FR:reactor/app/pane.layout.divider
 */
export function stepWidth(win: number, cur: number, key: string, shift: boolean): number | null {
  const step = shift ? 64 : 16;
  const max = paneMax(win);
  if (key === 'ArrowLeft') return clamp(cur + step, PANE_MIN, max);
  if (key === 'ArrowRight') return clamp(cur - step, PANE_MIN, max);
  if (key === 'Home') return PANE_MIN;
  if (key === 'End') return max;
  return null;
}

/**
 * The address as the host and the path, so the page mutes the path.
 * @req FR:reactor/app/pane.toolbar.address
 */
export function addressParts(url: string): { host: string; path: string } {
  if (!url) return { host: '', path: '' };
  try { const u = new URL(url); return { host: u.host, path: u.pathname + u.search + u.hash }; } catch { return { host: '', path: url }; }
}

const PR = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/;
function prOf(url: string) {
  try { const u = new URL(url); return u.hostname === 'github.com' ? PR.exec(u.pathname) : null; } catch { return null; }
}

/**
 * `repo n` for a PR address, from the shared PR name.
 * @req FR:reactor/app/pane.toolbar.chip
 */
export function chipOf(url: string): string | null { const m = prOf(url); return m ? prRef(m[2]!, m[3]!) : null; }

/** What the toolbar shows of an address: a PR, or any other page by its host. */
export type Crumb = { kind: 'pr'; owner: string; repo: string; number: number; title: string } | { kind: 'page'; host: string };

/**
 * The title of a PR from its GitHub page title, `Title by user · Pull Request #n · owner/repo`; empty for any other title.
 * @req FR:reactor/app/pane.toolbar.chip
 */
export function prTitleOf(pageTitle: string): string {
  const parts = pageTitle.split(' · ');
  if (parts.length < 3 || !/^Pull Request #\d+$/.test(parts[parts.length - 2] ?? '')) return '';
  return parts.slice(0, -2).join(' · ').replace(/ by \S+$/, '');
}

/**
 * The breadcrumb of an address, or null when there is none.
 * @req FR:reactor/app/pane.toolbar.chip
 * @req FR:reactor/app/pane.toolbar.chip.other
 */
export function crumbOf(url: string, pageTitle: string): Crumb | null {
  const m = prOf(url);
  if (m) return { kind: 'pr', owner: m[1]!, repo: m[2]!, number: Number(m[3]), title: prTitleOf(pageTitle) };
  const { host } = addressParts(url);
  return host ? { kind: 'page', host } : null;
}

/**
 * `owner/repo#n` for a PR address, as a row key.
 * @req FR:reactor/app/pane.active
 */
export function prKeyOf(url: string): string | null { const m = prOf(url); return m ? `${m[1]}/${m[2]}#${m[3]}` : null; }

/**
 * What the toolbar shows of the pane state.
 * @req FR:reactor/app/pane.toolbar.history
 * @req FR:reactor/app/pane.toolbar.loading
 */
export function toolbarState(s: PaneState): { backDisabled: boolean; forwardDisabled: boolean; reload: 'reload' | 'stop'; bar: boolean } {
  return { backDisabled: !s.canBack, forwardDisabled: !s.canForward, reload: s.loading ? 'stop' : 'reload', bar: s.loading };
}

/**
 * The page's key map, for the page and for keys the pane view sends back.
 * @req FR:reactor/app/pane.keys
 */
export function paneKey(e: { key: string; meta: boolean; ctrl: boolean; shift: boolean; alt?: boolean }): 'address' | 'toggle' | 'back' | 'forward' | 'cycle' | 'escape' | null {
  const mod = e.meta || e.ctrl;
  // Cmd+L, Ctrl+L, and Alt+D focus the address bar. @req FR:reactor/app/pane.toolbar.address.focus
  if ((mod && !e.alt && e.key.toLowerCase() === 'l') || (e.alt && !mod && e.key.toLowerCase() === 'd')) return 'address';
  if (mod && e.key === '\\') return 'toggle';
  if (mod && e.key === '[') return 'back';
  if (mod && e.key === ']') return 'forward';
  if (!mod && e.key === 'F6') return 'cycle';
  if (!mod && e.key === 'Escape') return 'escape';
  return null;
}

/**
 * The width the pane takes at the end of the window, which no layer may enter: the dock width while the dock shows, else 0.
 * The pane view paints above the page, so a layer in this strip would sit under the view; layers stay beside it, and the pane never hides for one.
 * @req FR:reactor/app/pane.layer
 * @req FR:reactor/app/pane.layer.region
 */
export const paneReserve = (dock: { open: boolean; hidden: boolean; width: number }): number => (dock.open && !dock.hidden ? Math.max(0, Math.round(dock.width)) : 0);
