/**
 * The run registry: every session and server Reactor started, saved atomically so a restart still knows them.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';
import { isActive, type Run, type RunKind, type RunStatus } from './types';

export interface Registry {
  start(o: { key: string; kind: RunKind; backend: string; request?: string; pid?: number; attempt?: number }): Run;
  update(id: string, patch: Partial<Pick<Run, 'pid' | 'status' | 'cpu' | 'memMB' | 'servers' | 'attempt' | 'backend'>>): Run | undefined;
  finish(id: string, status: Exclude<RunStatus, 'starting' | 'running'>): Run | undefined;
  get(id: string): Run | undefined;
  /** Every kept run, oldest first. */
  list(): Run[];
  active(): Run[];
  /** Ends each run an earlier process left active, as failed. Answers their ids. */
  reconcile(): string[];
  subscribe(fn: () => void): () => void;
}

/** The runs file: `REACTOR_RUNS_FILE`, else `~/.xe/reactor/runs.json`. @req FR:reactor/sweep-driver/registry.persist */
export function runsFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_RUNS_FILE || reactorPath('runs.json');
}

const STATUSES: RunStatus[] = ['starting', 'running', 'done', 'failed', 'cancelled', 'timeout'];
const isRun = (x: unknown): x is Run => {
  const o = x as Record<string, unknown> | null;
  return !!o && typeof o === 'object' && typeof o.id === 'string' && typeof o.key === 'string' && typeof o.kind === 'string' && typeof o.backend === 'string'
    && typeof o.startedAt === 'string' && STATUSES.includes(o.status as RunStatus) && typeof o.servers === 'number' && typeof o.attempt === 'number';
};

/**
 * @req FR:reactor/sweep-driver/registry.record
 * @req FR:reactor/sweep-driver/registry.persist
 * @req FR:reactor/sweep-driver/registry.persist.prune
 * @req FR:reactor/sweep-driver/registry.@http.events
 * @req FR:reactor/sweep-driver/arc.backend
 */
export function createRegistry({ file, now = () => new Date(), id = randomUUID, max = 200 }: { file: string; now?: () => Date; id?: () => string; max?: number }): Registry {
  let runs: Run[] = [];
  try { const x: unknown = JSON.parse(readFileSync(file, 'utf8')); runs = Array.isArray((x as { runs?: unknown })?.runs) ? (x as { runs: unknown[] }).runs.filter(isRun) : []; } catch { /* no file yet, or a bad one */ }
  const subs = new Set<() => void>();
  const notify = () => { for (const fn of subs) fn(); };
  const prune = () => {
    const done = runs.filter((r) => !isActive(r));
    const drop = new Set(done.slice(0, Math.max(0, done.length - max)).map((r) => r.id));
    if (drop.size) runs = runs.filter((r) => !drop.has(r.id));
  };
  const save = () => { prune(); try { writeAtomic(file, { v: 1, runs }); } catch { /* a registry that cannot be saved never stops a run */ } };
  const patch = (rid: string, p: Partial<Run>, persist: boolean): Run | undefined => {
    const i = runs.findIndex((r) => r.id === rid);
    if (i < 0) return undefined;
    runs[i] = { ...runs[i]!, ...p };
    if (persist) save();
    notify();
    return runs[i];
  };
  return {
    start(o) {
      const run: Run = { id: id(), key: o.key, kind: o.kind, backend: o.backend, startedAt: now().toISOString(), status: 'starting', servers: 0, attempt: o.attempt ?? 1, ...(o.pid !== undefined ? { pid: o.pid } : {}), ...(o.request ? { request: o.request } : {}) };
      runs.push(run);
      save();
      notify();
      return run;
    },
    // A change of status is saved; a new figure only reaches the page.
    update: (rid, p) => patch(rid, p, p.status !== undefined || p.pid !== undefined || p.attempt !== undefined || p.backend !== undefined),
    finish: (rid, status) => patch(rid, { status, endedAt: now().toISOString() }, true),
    get: (rid) => runs.find((r) => r.id === rid),
    list: () => runs.map((r) => ({ ...r })),
    active: () => runs.filter(isActive).map((r) => ({ ...r })),
    reconcile() {
      const stale = runs.filter(isActive).map((r) => r.id);
      if (!stale.length) return [];
      runs = runs.map((r) => (isActive(r) ? { ...r, status: 'failed' as const, endedAt: now().toISOString() } : r));
      save();
      notify();
      return stale;
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
