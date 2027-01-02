/**
 * What the shell asks of the host, in the main process or across the line to the host process.
 * The isolated link keeps the host in its own process: a stall of the host never freezes the window or the PR pane.
 * @req FR:reactor/app/host.isolated
 */
import { createRpc, type Port, type Rpc } from '../src/host/rpc';
import type { AppMetric } from '../src/host/driver/memory';
import { isActive } from '../src/host/driver/types';
import type { buildHost } from './host-core';
import type { QuitState } from './quit';
import { READY_MS, RESTART_WINDOW_MS, HOST_STOP_MS as STOP_MS } from '../src/host/limits';
export { READY_MS, RESTART_WINDOW_MS };

/** The quit state the page shows, as the driver takes it; none clears it. */
export type QuitShown = QuitState | undefined;


export interface HostLink {
  origin: string;
  /** The first address of the window: it carries the secret once. */
  entry: string;
  start(): void;
  stop(): Promise<void>;
  close(): Promise<void>;
  /** The local runs a quit would end, and whether a sweep is in flight. */
  activeRuns(): number;
  sweeping(): boolean;
  keepAwake(): boolean;
  drain(on: boolean): void;
  setQuit(state: QuitShown): void;
  onQuitAction(fn: (action: 'now' | 'cancel' | 'snooze') => void): void;
  catchUp(reason: 'resume' | 'unlock' | 'focus'): void;
  /** Tells the host whether a window of the app has the focus. */
  focus(on: boolean): void;
}

/** The host in this process. */
export function inProcessLink(core: Awaited<ReturnType<typeof buildHost>>): HostLink {
  const { host, store, sweep } = core;
  return {
    origin: host.origin,
    entry: host.entry,
    start: () => sweep.start(),
    stop: () => sweep.stop(),
    close: () => host.close(),
    activeRuns: () => sweep.driver.runs().filter((r) => isActive(r) && r.backend !== 'cloud').length,
    sweeping: () => sweep.driver.sweeping(),
    keepAwake: () => sweep.driver.keepAwake(),
    drain: (on) => sweep.driver.drain(on),
    setQuit: (s) => sweep.driver.setQuit(s),
    onQuitAction: (fn) => { sweep.driver.onQuitAction = fn; },
    catchUp: (reason) => void store.catchUp(reason),
    focus: () => undefined,
  };
}

/** A host process as the link sees it: a port, its end, and a way to stop only it. */
export interface Child { port: Port; onExit(fn: (code: number | null) => void): void; kill(): void }

/** The state the host process pushes: the local runs, and whether a sweep is in flight. */
export interface HostState { active: number; sweeping: boolean; awake?: boolean }
/** The process list the host reads for the memory of Reactor's own parts. */
export interface MetricsPush { metrics: AppMetric[]; kinds: Record<number, 'board' | 'pane'> }

export interface IsolatedOptions {
  spawn: () => Child;
  secret: string;
  /** The port of the last start, for the first start of the host. @req FR:reactor/app/host.port */
  port?: number;
  log: (event: string, fields?: Record<string, unknown>) => void;
  metrics: () => MetricsPush;
  /** Reads the page of a site the owner listed, for an agent. */
  readPage?: (url: string, hosts: string[]) => Promise<{ url: string; text: string }>;
  /** Restarts the app when the host asks (Setup, an update). */
  restart: () => void;
  /** The host started again after it stopped: the shell may tell the owner. */
  restarted?: () => void;
  /** The host stopped twice in a minute: the shell tells the owner and stops starting it. */
  gone?: () => void;
  now?: () => number;
  readyMs?: number;
  metricsMs?: number;
  stopMs?: number;
  /** Starts the push timer; tests pass a fake. */
  every?: (fn: () => void, ms: number) => () => void;
}


/**
 * Starts the host process and keeps one. A stop of the process that no quit asked for starts it again once, with the same port and secret, so the page keeps its address; a second stop within a minute is left.
 * @req FR:reactor/app/host.isolated
 */
export async function isolatedLink(o: IsolatedOptions): Promise<HostLink> {
  const now = o.now ?? Date.now;
  const every = o.every ?? ((fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); });
  let child: Child | undefined;
  let rpc: Rpc | undefined;
  let stopPush: (() => void) | undefined;
  let closing = false;
  let started = false;
  let drained = false;
  let focused = false;
  let quitState: unknown = null;
  let lastStop = -Infinity;
  let state: HostState = { active: 0, sweeping: false };
  let origin = '';
  let entry = '';
  let port = 0;
  let action: ((a: 'now' | 'cancel' | 'snooze') => void) | undefined;

  const launch = (restarted: boolean): Promise<void> => new Promise<void>((ok, fail) => {
    const c = o.spawn();
    const r = createRpc(c.port);
    child = c;
    rpc = r;
    let ready = false;
    const timer = setTimeout(() => { if (!ready) { fail(new Error('Reactor did not start in time. Quit and open it again.')); c.kill(); } }, o.readyMs ?? READY_MS);
    (timer as { unref?: () => void }).unref?.();
    r.on('ready', (d) => {
      const v = d as { origin: string; entry: string; port: number };
      ready = true;
      clearTimeout(timer);
      origin = v.origin; entry = v.entry; port = v.port;
      ok();
    });
    r.on('state', (d) => { state = d as HostState; });
    r.on('quit-action', (d) => action?.(d as 'now' | 'cancel' | 'snooze'));
    r.on('restart', () => o.restart());
    r.on('log', (d) => { const v = d as { event: string; fields?: Record<string, unknown> }; o.log(v.event, v.fields); });
    r.handle('readPage', async (a) => { const v = a as { url: string; hosts: string[] }; if (!o.readPage) throw new Error('Reading a page is not on in this build.'); return o.readPage(v.url, v.hosts); });
    c.onExit((code) => {
      if (c !== child) return;
      r.close('Reactor stopped. Open it again.');
      clearTimeout(timer);
      if (!ready) { fail(new Error('Reactor stopped before it started. Open it again.')); return; }
      if (closing) return;
      state = { active: 0, sweeping: false };
      o.log('host.exit', { code });
      const t = now();
      const again = t - lastStop > RESTART_WINDOW_MS;
      lastStop = t;
      if (!again) { o.log('host.gone', { code }); o.gone?.(); return; }
      void launch(true).then(async () => {
        if (started) await rpc?.call('start').catch(() => undefined);
        if (drained) rpc?.emit('drain', true);
        if (quitState) rpc?.emit('quit', quitState);
        rpc?.emit('focus', focused);
        o.log('host.restarted', { code });
        o.restarted?.();
      }).catch((e) => { o.log('host.gone', { error: e instanceof Error ? e.message : String(e) }); o.gone?.(); });
    });
    r.emit('init', { secret: o.secret, port: restarted ? port : o.port ?? 0, restarted });
    const push = () => r.emit('metrics', o.metrics());
    push();
    stopPush?.();
    stopPush = every(push, o.metricsMs ?? 2000);
  });

  await launch(false);
  return {
    get origin() { return origin; },
    get entry() { return entry; },
    start: () => { started = true; void rpc?.call('start').catch((e: Error) => o.log('host.start.failed', { error: e.message })); },
    stop: async () => { await rpc?.call('stop', undefined, o.stopMs ?? STOP_MS).catch((e: Error) => o.log('host.stop.late', { error: e.message })); },
    close: async () => {
      closing = true;
      stopPush?.();
      await rpc?.call('close', undefined, o.stopMs ?? STOP_MS).catch((e: Error) => o.log('host.close.late', { error: e.message }));
      child?.kill();
    },
    activeRuns: () => state.active,
    sweeping: () => state.sweeping,
    keepAwake: () => !!state.awake,
    drain: (on) => { drained = on; rpc?.emit('drain', on); },
    setQuit: (s) => { quitState = s; rpc?.emit('quit', s); },
    onQuitAction: (fn) => { action = fn; },
    catchUp: (reason) => rpc?.emit('catchUp', reason),
    focus: (on) => { focused = on; rpc?.emit('focus', on); },
  };
}
