/**
 * The page's host over the local HTTP routes. The shell bridge opens links when there is one.
 */
import type { Banner, PageState, PrAction, SavedActions } from '@xerilium/catalyst-queue/schema';
import { detectPlatform, type AccountView, type OpenOptions, type PaneCommand, type PaneEvent, type PaneHost, type Platform, type PolicyView, type QueueHost, type ShellCommand } from '@xerilium/catalyst-ui';
import { CATALYST_VERSION } from '../version';

/** What the page asks the host to do. `confirm` lists the `approve` and `autopilot` keys the owner approved. */
export type ReactorAction = { type: 'refresh' } | { type: 'run'; confirm?: string[] };

/** The host the page gets: the queue host plus saved actions, comments, and page state. */
export type ReactorHost = Omit<QueueHost, 'act'> & {
  act(action: ReactorAction): Promise<void>;
  actions(): Promise<SavedActions>;
  setAction(key: string, action: { kind: PrAction['kind'] } | null): Promise<void>;
  setComment(key: string, text: string | null): Promise<void>;
  /** Without an argument, reads the page state; with one, saves it and returns it. */
  state(next?: PageState): Promise<PageState>;
  saveState(state: PageState): Promise<void>;
};

/** Throws the host's plain message; a 409 from a run carries the keys that need a go. */
async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { message?: string; pending?: string[] };
  throw Object.assign(new Error(body.message ?? 'That failed.'), body.pending ? { pending: body.pending } : {});
}

/** `owner/repo#n` as the route path. */
const route = (kind: 'actions' | 'comments', key: string) => `/api/${kind}/${key.replace('#', '/').split('/').map(encodeURIComponent).join('/')}`;

/** The shell bridge: `window.reactor` in the desktop shell, absent in a browser. */
interface Bridge {
  open(url: string, options?: OpenOptions): void; pane?(c: PaneCommand): void; onPane?(fn: (e: PaneEvent) => void): () => void;
  platform?: Platform; onCommand?(fn: (c: ShellCommand) => void): () => void; fullscreen?(): Promise<boolean>; onFullscreen?(fn: (on: boolean) => void): () => void; about?(): unknown; menu?(): unknown;
  confirm?(o: { message: string; detail?: string; confirm: string; cancel: string }): Promise<boolean>; setTheme?(mode: 'system' | 'light' | 'dark'): unknown; version?: string;
}
const bridge = () => (globalThis as { reactor?: Bridge }).reactor;

declare global { interface Window { reactor?: Bridge } }

/**
 * @req FR:reactor/app/host.bridge
 * @req FR:reactor/app/host.bridge.open
 * @req FR:reactor/app/host.bridge.state
 * @req FR:reactor/app/host.focus
 * @req FR:reactor/app/host.release
 * @req FR:reactor/board-page/$queue-host
 * @req FR:reactor/actions/set.@http
 * @req FR:reactor/actions/comment.@http
 * @req FR:reactor/actions/run.@http
 * @req FR:reactor/queue-feed/fresh.@http.state
 * @req FR:reactor/app/host.state
 * @req FR:reactor/board-page/read.web
 */
export function httpHost(): ReactorHost {
  let focus: string[] = [];
  let release: string[] = [];
  /** A route that answers a list of strings, or an empty list when the host has none. */
  const names = (url: string) => fetch(url).then((r) => r.json()).then((x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [])).catch(() => [] as string[]);
  let paneOf: { r: Bridge; p: PaneHost } | undefined;
  return {
    get platform() { return bridge()?.platform ?? detectPlatform(); },
    // A browser has no menu, so there is nothing to hear.
    onCommand: (fn) => bridge()?.onCommand?.(fn) ?? (() => undefined),
    get fullscreen() { const r = bridge(); return r?.fullscreen ? () => r.fullscreen!() : undefined; },
    get onFullscreen() { const r = bridge(); return r?.onFullscreen ? (fn: (on: boolean) => void) => r.onFullscreen!(fn) : undefined; },
    get menu() { const r = bridge(); return r?.menu ? () => { void r.menu!(); } : undefined; },
    get confirm() { const r = bridge(); return r?.confirm ? (o: { message: string; detail?: string; confirm: string; cancel: string }) => r.confirm!(o) : undefined; },
    get setTheme() { const r = bridge(); return r?.setTheme ? (m: 'system' | 'light' | 'dark') => { void r.setTheme!(m); } : undefined; },
    get version() { return CATALYST_VERSION; },
    get about() { const r = bridge(); return r?.about ? () => { void r.about!(); } : undefined; },
    async policy(next) {
      const res = await fetch('/api/policy', next ? { method: 'PUT', body: JSON.stringify(next) } : undefined);
      if (!res.ok) await fail(res);
      return (await res.json()) as PolicyView;
    },
    async account(pick) {
      const res = await fetch('/api/account', pick ? { method: 'PUT', body: JSON.stringify({ source: pick }) } : undefined);
      if (!res.ok) await fail(res);
      return (await res.json()) as AccountView;
    },
    searchRepos: (q) => names(`/api/policy/search?q=${encodeURIComponent(q)}`),
    focusRepos: () => focus,
    releaseRepos: () => release,
    /** @req FR:reactor/board-page/banner.input */
    async banners() {
      const x: unknown = await fetch('/api/banners').then((r) => r.json()).catch(() => []);
      return Array.isArray(x) ? (x as Banner[]) : [];
    },
    async queue() {
      // The page gets the focus repos before its first rows.
      [focus, release] = await Promise.all([names('/api/focus'), names('/api/release')]);
      const res = await fetch('/api/queue');
      const body = await res.json();
      if (!res.ok) throw new Error((body as { message?: string }).message ?? 'Read failed.');
      return body;
    },
    async status() { return (await fetch('/api/status')).json(); },
    subscribe(fn) {
      const es = new EventSource('/api/events');
      es.addEventListener('change', fn);
      return () => es.close();
    },
    async act(a) {
      if (a.type === 'refresh') await fetch('/api/refresh', { method: 'POST' });
      else {
        const res = await fetch('/api/actions/run', { method: 'POST', body: JSON.stringify({ confirm: a.confirm ?? [] }) });
        if (!res.ok) await fail(res);
      }
    },
    async actions() { return (await fetch('/api/actions')).json(); },
    async setAction(key, action) {
      const res = await fetch(route('actions', key), action ? { method: 'PUT', body: JSON.stringify(action) } : { method: 'DELETE' });
      if (!res.ok) await fail(res);
    },
    async setComment(key, text) {
      const res = await fetch(route('comments', key), text === null ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify({ text }) });
      if (!res.ok) await fail(res);
    },
    // The page saves through `state(next)`, so one call reads and saves.
    async state(next) {
      if (next) { await this.saveState(next); return next; }
      return (await fetch('/api/state')).json();
    },
    async saveState(state) {
      const res = await fetch('/api/state', { method: 'PUT', body: JSON.stringify(state) });
      if (!res.ok) await fail(res);
    },
    // Without the shell, a link opens in a new tab, so a click is never dead.
    open(url, options) {
      const r = bridge();
      if (!r) { globalThis.open?.(url, '_blank', 'noopener'); return; }
      if (options) r.open(url, options); else r.open(url);
    },
    get pane() {
      // One object per bridge, so the page's effects keep their hold.
      const r = bridge();
      if (!r?.pane || !r.onPane) return undefined;
      if (paneOf?.r !== r) paneOf = { r, p: { command: (c) => r.pane!(c), onState: (fn) => r.onPane!(fn) } };
      return paneOf.p;
    },
  };
}
