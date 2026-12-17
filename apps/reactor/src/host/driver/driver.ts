/**
 * The sweep driver: it looks for pending work, asks the governor, and runs each item through an executor. Every edge is injected.
 */
import { readFileSync } from 'node:fs';
import type { PrSavedComment } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from '../actions';
import type { AgentDispatcher } from '../dispatch';
import { reactorPath } from '../userdir';
import type { Work, SweepExecutor, Outcome } from './executor';
import type { Governor } from './governor';
import type { Registry } from './registry';
import { DEFAULT_SERVER_PATTERN, type Sampler } from './sampler';
import { type DriverState, type DriverView, type Run, type RunKind, type RunStatus } from './types';

/** The edge to time. A test drives it by hand. */
export interface Clock {
  now(): number;
  /** Calls `fn` every `ms`. Answers the stop. */
  every(fn: () => void, ms: number): () => void;
  /** Calls `fn` once after `ms`. Answers the stop. */
  after(fn: () => void, ms: number): () => void;
}
export const realClock: Clock = {
  now: () => Date.now(),
  every(fn, ms) { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); },
  after(fn, ms) { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
};

/** The pause file: `REACTOR_DRIVER_FILE`, else `~/.xe/reactor/driver.json`. @req FR:reactor/sweep-driver/switch.state.persist */
export function driverFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_DRIVER_FILE || reactorPath('driver.json');
}

export interface DriverDeps {
  /** In order of choice; the last one is the UI executor, the default. @req FR:reactor/sweep-driver/arc.seam */
  executors: SweepExecutor[];
  dispatcher: Pick<AgentDispatcher, 'list' | 'claim' | 'finish' | 'reclaim'>;
  comments: { list(): PrSavedComment[]; /** Called when a comment run is done. */ consume(c: PrSavedComment): void };
  registry: Registry;
  governor: Governor;
  sampler: Sampler;
  /** The saved settings. */
  values: () => Record<string, string>;
  clock?: Clock;
  file?: string;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

export interface Driver {
  /** Reconciles, then starts the tick and the sampling. */
  start(): void;
  /** Ends the timers and stops each run. A run that stops this way goes back to queued at the next start. */
  stop(): void;
  /** Looks for work at once: an action was saved. */
  poke(): void;
  /** One look for work. Two calls at once make one look and one more after it. */
  tick(): Promise<void>;
  /** One sample of the machine and of each run. */
  sample(): Promise<void>;
  view(): DriverView;
  pause(): void;
  resume(): void;
  /** Stops one run. Answers it, or undefined when there is none. */
  cancel(runId: string): Run | undefined;
  runs(): Run[];
  /** Calls `fn` when a run, the load, or the state changes. */
  subscribe(fn: () => void): () => void;
  /** Resolves when no run is going. */
  idle(): Promise<void>;
}

const ORDER: Record<Work['kind'], number> = { sweep: 0, review: 1, assist: 2, comment: 3 };
const runKind = (w: Work): RunKind => (w.kind === 'comment' ? 'assist' : w.kind);
const TICK_MS = 10_000;
const SAMPLE_MS = 5_000;

/** @req FR:reactor/sweep-driver/switch.config */
export const isOn = (values: Record<string, string>): boolean => /^(true|on|yes|1)$/i.test((values['queue.agent.auto'] ?? '').trim());

/** The wall clock of a run, in ms. @req FR:reactor/sweep-driver/run.timeout */
export function timeoutMs(values: Record<string, string>): number {
  const n = Number(values['queue.agent.timeoutMin']);
  return (Number.isInteger(n) && n >= 1 && n <= 240 ? n : 15) * 60_000;
}

/** The server pattern of the settings, or the default. @req FR:reactor/sweep-driver/governor.tree.server */
export function serverPattern(values: Record<string, string>): RegExp {
  const p = values['queue.agent.serverPattern']?.trim();
  if (!p) return DEFAULT_SERVER_PATTERN;
  try { return new RegExp(p, 'i'); } catch { return DEFAULT_SERVER_PATTERN; }
}

interface Entry { runId: string; key: string; runKind: RunKind; ac: AbortController; why?: 'timeout' | 'cancel' | 'shutdown'; request?: string; done: Promise<void> }

/**
 * @req FR:reactor/sweep-driver/switch.off
 * @req FR:reactor/sweep-driver/switch.state
 * @req FR:reactor/sweep-driver/switch.state.persist
 * @req FR:reactor/sweep-driver/switch.state.pause
 * @req FR:reactor/sweep-driver/switch.state.keep
 * @req FR:reactor/sweep-driver/switch.audit
 * @req FR:reactor/sweep-driver/run.input
 * @req FR:reactor/sweep-driver/run.order
 * @req FR:reactor/sweep-driver/run.claim
 * @req FR:reactor/sweep-driver/run.claim.once
 * @req FR:reactor/sweep-driver/run.claim.reconcile
 * @req FR:reactor/sweep-driver/run.tick
 * @req FR:reactor/sweep-driver/run.tick.single
 * @req FR:reactor/sweep-driver/run.comment
 * @req FR:reactor/sweep-driver/run.timeout
 * @req FR:reactor/sweep-driver/run.retry
 * @req FR:reactor/sweep-driver/run.cancel
 * @req FR:reactor/sweep-driver/run.output
 * @req FR:reactor/sweep-driver/arc.seam
 * @req FR:reactor/sweep-driver/arc.seam.same
 * @req FR:reactor/sweep-driver/governor.nokill
 * @req FR:reactor/sweep-driver/governor.tree
 * @req NFR:reactor/sweep-driver/cost
 */
export function createDriver(d: DriverDeps): Driver {
  const clock = d.clock ?? realClock;
  const file = d.file ?? driverFile();
  const log = d.log ?? (() => undefined);
  const subs = new Set<() => void>();
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Entry>();
  let paused = false;
  try { paused = (JSON.parse(readFileSync(file, 'utf8')) as { paused?: unknown }).paused === true; } catch { /* not paused */ }
  let stops: (() => void)[] = [];
  let looking: Promise<void> | undefined;
  let again = false;
  let sampling: Promise<void> | undefined;

  const emit = () => { for (const fn of subs) fn(); };
  const usage = () => {
    const active = d.registry.active();
    return { sessions: active.filter((r) => r.kind !== 'server').length, servers: active.reduce((a, r) => a + r.servers, 0) };
  };
  const enabled = () => isOn(d.values());
  const state = (): DriverState => (!enabled() ? 'off' : paused ? 'paused' : d.governor.held() ? 'held' : 'running');
  const keyOf = (key: string, kind: RunKind) => `${key.toLowerCase()}|${kind}`;

  /** The pending work, in order: sweep, review, assist, comment; oldest first. @req FR:reactor/sweep-driver/run.order */
  const pending = (): Work[] => {
    const out: Work[] = d.dispatcher.list().filter((r) => r.status === 'queued').map((r) => ({ id: r.id, key: r.key, kind: r.kind, repoClass: r.repoClass, ...(r.command ? { command: r.command } : {}), at: r.at }));
    for (const c of d.comments.list()) out.push({ id: `comment:${c.key}:${c.at}`, key: c.key, kind: 'comment', repoClass: 'other', comment: c.text, at: c.at });
    return out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.at.localeCompare(b.at));
  };

  /** Ends the run of a request the owner cleared. @req FR:reactor/sweep-driver/run.cancel */
  const reapCleared = () => {
    const open = new Set(d.dispatcher.list().filter((r) => r.status === 'claimed').map((r) => r.id));
    for (const e of inflight.values()) if (e.request && !e.request.startsWith('comment:') && !open.has(e.request) && !e.ac.signal.aborted) { e.why = 'cancel'; e.ac.abort(); }
  };

  const end = (w: Work, e: Entry, status: Exclude<RunStatus, 'starting' | 'running'>, error?: string) => {
    d.registry.finish(e.runId, status);
    if (e.why !== 'shutdown') {
      if (!w.id.startsWith('comment:')) d.dispatcher.finish(w.id, status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'failed');
      else if (status === 'done') { const c = d.comments.list().find((x) => x.key === w.key && `comment:${x.key}:${x.at}` === w.id); if (c) d.comments.consume(c); }
    }
    log(status === 'done' ? 'driver.stop' : status === 'failed' || status === 'timeout' ? 'driver.failure' : 'driver.stop', { key: w.key, request: w.id, run: e.runId, status, ...(error ? { error } : {}) });
  };

  const execute = async (w: Work, ex: SweepExecutor, e: Entry): Promise<void> => {
    const stopTimer = clock.after(() => { e.why = 'timeout'; e.ac.abort(); }, timeoutMs(d.values()));
    let status: Exclude<RunStatus, 'starting' | 'running'> = 'failed';
    let error: string | undefined;
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        let out: Outcome;
        try {
          out = await ex.run(w, { signal: e.ac.signal, spawned: (i) => { d.registry.update(e.runId, { backend: i.backend, status: 'running', ...(i.pid !== undefined ? { pid: i.pid } : {}) }); } });
        } catch (x) { out = { status: 'failed', error: x instanceof Error ? x.message : String(x), retryable: true }; }
        error = out.error;
        if (e.ac.signal.aborted) { status = e.why === 'timeout' ? 'timeout' : 'cancelled'; break; }
        if (out.status === 'failed' && out.retryable && attempt === 1) {
          log('driver.retry', { key: w.key, request: w.id, run: e.runId, error });
          d.registry.update(e.runId, { attempt: 2, status: 'starting' });
          continue;
        }
        status = out.status;
        break;
      }
    } finally { stopTimer(); }
    end(w, e, status, error);
  };

  const begin = (w: Work, ex: SweepExecutor): void => {
    const rk = runKind(w);
    if (!w.id.startsWith('comment:') && !d.dispatcher.claim(w.id)) return;
    const run = d.registry.start({ key: w.key, kind: rk, backend: ex.name, request: w.id });
    log('driver.claim', { key: w.key, request: w.id, run: run.id, kind: w.kind });
    log('driver.start', { key: w.key, request: w.id, run: run.id, executor: ex.name });
    const e: Entry = { runId: run.id, key: w.key, runKind: rk, ac: new AbortController(), request: w.id, done: Promise.resolve() };
    inflight.set(keyOf(w.key, rk), e);
    entries.set(run.id, e);
    e.done = execute(w, ex, e).catch((x: unknown) => { d.registry.finish(run.id, 'failed'); log('driver.failure', { key: w.key, request: w.id, error: x instanceof Error ? x.message : String(x) }); }).finally(() => {
      inflight.delete(keyOf(w.key, rk));
      entries.delete(run.id);
      emit();
      // A freed slot may let the next item start.
      void api.tick();
    });
  };

  const look = async () => {
    reapCleared();
    if (!enabled() || paused) return;
    for (;;) {
      if (!d.governor.admit(usage()).ok) return;
      const w = pending().find((x) => !inflight.has(keyOf(x.key, runKind(x))));
      if (!w) return;
      const ex = d.executors.find((x) => x.canRun(w));
      if (!ex) { log('driver.skip', { key: w.key, request: w.id, reason: 'no executor' }); return; }
      const before = inflight.size;
      begin(w, ex);
      // A claim another process won leaves nothing started; stop the loop rather than spin.
      if (inflight.size === before) return;
    }
  };

  const api: Driver = {
    start() {
      const stale = d.registry.reconcile();
      const back = d.dispatcher.reclaim(new Set());
      if (stale.length || back.length) log('driver.reconcile', { runs: stale.length, requests: back.length });
      stops = [clock.every(() => void api.tick(), TICK_MS), clock.every(() => void api.sample(), SAMPLE_MS)];
      void api.sample().then(() => api.tick());
    },
    stop() {
      for (const s of stops) s();
      stops = [];
      for (const e of inflight.values()) { e.why = 'shutdown'; e.ac.abort(); }
    },
    poke() { void api.tick(); },
    tick() {
      if (looking) { again = true; return looking; }
      looking = look().catch((x: unknown) => log('driver.failure', { error: x instanceof Error ? x.message : String(x) })).finally(() => {
        looking = undefined;
        if (again) { again = false; void api.tick(); }
      });
      return looking;
    },
    sample() {
      sampling ??= (async () => {
        try {
          d.governor.push(await d.sampler.machine());
          const live = d.registry.active().filter((r) => r.pid !== undefined);
          if (live.length) {
            const tree = await d.sampler.tree(live.map((r) => r.pid!), serverPattern(d.values()));
            for (const r of live) { const t = tree.get(r.pid!); if (t) d.registry.update(r.id, { servers: t.servers, ...(t.cpu !== undefined ? { cpu: t.cpu } : {}), ...(t.memMB !== undefined ? { memMB: t.memMB } : {}) }); }
          }
          // A resume lets the next item start.
          if (!d.governor.held()) void api.tick();
        } catch (x) { log('driver.failure', { error: x instanceof Error ? x.message : String(x) }); } finally { sampling = undefined; emit(); }
      })();
      return sampling;
    },
    view() {
      const s = state();
      return { enabled: enabled(), state: s, ...(s === 'held' && d.governor.reason() ? { reason: d.governor.reason()! } : {}), capacity: d.governor.capacity(usage()), history: d.governor.history(), events: d.governor.events() };
    },
    pause() { paused = true; try { writeAtomic(file, { paused }); } catch { /* the flag lives until restart */ } emit(); },
    resume() { paused = false; try { writeAtomic(file, { paused }); } catch { /* the flag lives until restart */ } emit(); void api.tick(); },
    cancel(runId) {
      const run = d.registry.get(runId);
      const e = entries.get(runId);
      if (e && !e.ac.signal.aborted) { e.why = 'cancel'; e.ac.abort(); }
      return run ? d.registry.get(runId) : undefined;
    },
    runs: () => d.registry.list(),
    subscribe(fn) {
      subs.add(fn);
      const offs = [d.registry.subscribe(fn), d.governor.subscribe(fn)];
      return () => { subs.delete(fn); for (const o of offs) o(); };
    },
    async idle() { while (inflight.size) await Promise.all([...inflight.values()].map((e) => e.done)); },
  };
  return api;
}
