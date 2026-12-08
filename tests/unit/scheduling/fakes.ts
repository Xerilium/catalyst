/**
 * In-memory ports for scheduling tests.
 */

import type {
  Deps, ExecResult, ExecSpec, LedgerEvent, LoadedSchedule, LockInfo, ScheduleState, Store,
} from '../../../src/scheduling/types';

export class MemStore implements Store {
  stop = false;
  states = new Map<string, ScheduleState>();
  log: LedgerEvent[] = [];
  locks = new Map<string, LockInfo>();
  private k = (s: string, id: string) => `${s}/${id}`;
  stopped() { return this.stop; }
  state(s: string, id: string) { return this.states.get(this.k(s, id)) ?? { paused: false, failures: 0 }; }
  saveState(s: string, id: string, st: ScheduleState) { this.states.set(this.k(s, id), { ...st }); }
  events(_s: string, id: string) { return this.log.filter((e) => e.schedule === id); }
  append(_s: string, e: LedgerEvent) { this.log.push(e); }
  lock(s: string, id: string) { return this.locks.get(this.k(s, id)); }
  acquire(s: string, id: string, l: LockInfo) { if (this.locks.has(this.k(s, id))) { return false; } this.locks.set(this.k(s, id), l); return true; }
  setLock(s: string, id: string, l: LockInfo) { this.locks.set(this.k(s, id), l); }
  clearLock(s: string, id: string, owner?: { key: string; started?: number }) {
    const cur = this.locks.get(this.k(s, id));
    if (owner && cur && (cur.key !== owner.key || (owner.started !== undefined && cur.started !== owner.started))) { return; }
    this.locks.delete(this.k(s, id));
  }
  logs = new Map<string, string>();
  logPath(s: string, id: string) { return this.logs.has(this.k(s, id)) ? `/state/${s}/logs/${id}.log` : undefined; }
  writeLog(s: string, id: string, text: string) { this.logs.set(this.k(s, id), text); }
  types(id?: string) { return this.log.filter((e) => !id || e.schedule === id).map((e) => e.type); }
}

export const sched = (over: Partial<LoadedSchedule> = {}): LoadedSchedule => ({
  id: 'job',
  enabled: true,
  tz: 'UTC',
  on: [{ every: '1h' }],
  playbook: { path: 'pb', inputs: { a: '1' } },
  catchUp: 'latest',
  maxAgeMs: 6 * 3600_000,
  timeoutMs: 3600_000,
  retry: { max: 2, backoffMs: 300_000, on: ['error', 'timeout'] },
  env: [],
  scope: 'repo',
  scopeKey: 'repo-x',
  root: '/repo',
  ...over,
});

export interface Harness {
  deps: Deps;
  store: MemStore;
  now: { value: number };
  execs: ExecSpec[];
  spawned: ExecSpec[];
  checkResult: { value: ExecResult | ((s: ExecSpec) => ExecResult) };
  alive: Set<number>;
  schedules: LoadedSchedule[];
  nextPid: { value: number };
}

export function harness(schedules: LoadedSchedule[], nowIso: string, host = 'laptop'): Harness {
  const store = new MemStore();
  const now = { value: Date.parse(nowIso) };
  const execs: ExecSpec[] = [];
  const spawned: ExecSpec[] = [];
  const alive = new Set<number>();
  const nextPid = { value: 100 };
  const checkResult: Harness['checkResult'] = { value: { code: 0, stdout: 'run\n', timedOut: false } };
  const deps: Deps = {
    clock: { now: () => now.value },
    store,
    host,
    source: { load: () => ({ schedules: h.schedules, errors: [], warnings: [] }) },
    commands: {
      check: (s) => (s.check ? { file: 'check', args: [s.id], timeoutMs: 30_000 } : undefined),
      worker: (s, key, slot) => ({ file: 'worker', args: [s.id, key, String(slot)] }),
      playbook: (s) => ({ file: 'catalyst', args: ['run', s.playbook.path], timeoutMs: s.timeoutMs }),
    },
    process: {
      exec: async (spec) => {
        execs.push(spec);
        const r = checkResult.value;
        return typeof r === 'function' ? r(spec) : r;
      },
      spawnDetached: (spec) => {
        spawned.push(spec);
        const pid = nextPid.value++;
        alive.add(pid);
        return { pid };
      },
      isAlive: (pid) => alive.has(pid),
    },
  };
  const h: Harness = { deps, store, now, execs, spawned, checkResult, alive, schedules, nextPid };
  return h;
}
