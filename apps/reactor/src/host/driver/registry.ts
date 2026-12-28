/**
 * The run registry: every session and server Reactor started, saved atomically so a restart still knows them.
 */
import { readJsonFile } from '../atomic';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSaver } from './saver';
import { reactorPath } from '../userdir';
import { isActive, isFailed, type Run, type RunKind, type RunStatus } from './types';

export interface Registry {
  /** @req FR:reactor/sweep-driver/registry.record.pr */
  start(o: { key: string; kind: RunKind; backend: string; request?: string; pid?: number; attempt?: number; title?: string }): Run;
  update(id: string, patch: Partial<Pick<Run, 'pid' | 'status' | 'cpu' | 'memMB' | 'servers' | 'attempt' | 'backend' | 'sessionId' | 'outcome' | 'url' | 'error' | 'command' | 'ranWith' | 'ranArgs' | 'outFile' | 'procStart' | 'cwd' | 'model' | 'effort' | 'wip' | 'phases'>>): Run | undefined;
  finish(id: string, status: Exclude<RunStatus, 'starting' | 'running'>, extra?: { error?: string; attempt?: number; exitCode?: number; by?: import('../dispatch').EndedBy }): Run | undefined;
  /** Removes each failed, timed-out, and gave-up run. Answers how many. @req FR:reactor/sweep-driver/monitor.clear */
  clearFailed(): number;
  get(id: string): Run | undefined;
  /** Every kept run, oldest first. */
  list(): Run[];
  active(): Run[];
  /** Ends each run an earlier process left active, as failed. Answers their ids. */
  reconcile(keep?: Set<string>): string[];
  subscribe(fn: () => void): () => void;
  /** Writes a change that waits for the end of its window. */
  flush?(): void;
}

/** The runs file: `REACTOR_RUNS_FILE`, else `~/.xe/reactor/runs.json`. @req FR:reactor/sweep-driver/registry.persist */
export function runsFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_RUNS_FILE || reactorPath('runs.json');
}

const STATUSES: RunStatus[] = ['starting', 'running', 'done', 'failed', 'gaveup', 'cancelled', 'timeout'];

/**
 * Folds the runs of one request that failed with no reason into the last of them, whose attempt becomes the count.
 * An old build retried a saved comment in a loop and left a row for each try.
 * @req FR:reactor/sweep-driver/monitor.clear
 */
export function dedupe(runs: Run[]): Run[] {
  const last = new Map<string, number>();
  const count = new Map<string, number>();
  const same = (r: Run) => r.status === 'failed' && !r.error && !!r.request;
  runs.forEach((r, i) => { if (same(r)) { last.set(r.request!, i); count.set(r.request!, (count.get(r.request!) ?? 0) + 1); } });
  return runs.filter((r, i) => !same(r) || last.get(r.request!) === i).map((r) => (same(r) && count.get(r.request!)! > 1 ? { ...r, attempt: count.get(r.request!)! } : r));
}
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
 * @req FR:reactor/sweep-driver/cloud.track.link
 */
export function createRegistry({ file, now = () => new Date(), id = randomUUID, max = 200 }: { file: string; now?: () => Date; id?: () => string; max?: number }): Registry {
  let runs: Run[] = [];
  try { const x: unknown = readJsonFile(file); runs = Array.isArray((x as { runs?: unknown })?.runs) ? dedupe((x as { runs: unknown[] }).runs.filter(isRun)) : []; } catch { /* no file yet, or a bad one */ }
  const subs = new Set<() => void>();
  const notify = () => { for (const fn of subs) fn(); };
  const prune = () => {
    const done = runs.filter((r) => !isActive(r));
    const drop = new Set(done.slice(0, Math.max(0, done.length - max)).map((r) => r.id));
    if (drop.size) runs = runs.filter((r) => !drop.has(r.id));
  };
  // The registry writes each change at once, since a pid must not be lost to a crash; a write with no change is skipped.
  const saver = createSaver(file, { windowMs: 0 });
  const save = () => { prune(); saver.save({ v: 1, runs }); };
  const patch = (rid: string, p: Partial<Run>, persist: boolean): Run | undefined => {
    const i = runs.findIndex((r) => r.id === rid);
    if (i < 0) return undefined;
    runs[i] = { ...runs[i]!, ...p };
    if (persist) save();
    notify();
    return runs[i];
  };
  return {
    flush: () => saver.flush(),
    start(o) {
      const hash = o.key.lastIndexOf('#');
      const n = Number(o.key.slice(hash + 1));
      const pr = hash > 0 && Number.isInteger(n) && n > 0 ? { repo: o.key.slice(0, hash), number: n } : {};
      const run: Run = { id: id(), key: o.key, kind: o.kind, backend: o.backend, startedAt: now().toISOString(), status: 'starting', servers: 0, attempt: o.attempt ?? 1, ...pr, ...(o.title ? { title: o.title } : {}), ...(o.pid !== undefined ? { pid: o.pid } : {}), ...(o.request ? { request: o.request } : {}) };
      runs.push(run);
      save();
      notify();
      return run;
    },
    // A change of status is saved; a new figure only reaches the page.
    update: (rid, p) => patch(rid, p, p.status !== undefined || p.sessionId !== undefined || p.pid !== undefined || p.attempt !== undefined || p.backend !== undefined || p.url !== undefined || p.command !== undefined || p.outFile !== undefined || p.model !== undefined || p.effort !== undefined || 'error' in p || p.wip !== undefined || p.phases !== undefined),
    finish: (rid, status, extra) => patch(rid, { status, endedAt: now().toISOString(), ...(extra?.error ? { error: extra.error } : status === 'failed' || status === 'gaveup' || status === 'timeout' ? { error: 'Stopped before it reported a reason' } : {}), ...(extra?.by ? { by: extra.by } : {}), ...(extra?.attempt !== undefined ? { attempt: extra.attempt } : {}), ...(extra?.exitCode !== undefined ? { exitCode: extra.exitCode } : {}) }, true),
    clearFailed() {
      const n = runs.filter(isFailed).length;
      if (!n) return 0;
      runs = runs.filter((r) => !isFailed(r));
      save();
      notify();
      return n;
    },
    get: (rid) => runs.find((r) => r.id === rid),
    list: () => runs.map((r) => ({ ...r })),
    active: () => runs.filter(isActive).map((r) => ({ ...r })),
    reconcile(keep = new Set()) {
      const stale = runs.filter((r) => isActive(r) && !keep.has(r.id)).map((r) => r.id);
      if (!stale.length) return [];
      runs = runs.map((r) => (isActive(r) && !keep.has(r.id) ? { ...r, status: 'failed' as const, endedAt: now().toISOString() } : r));
      save();
      notify();
      return stale;
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
