/**
 * The host lock: one driver per user, so two hosts never claim the same requests.
 */
import { execFileSync } from 'node:child_process';
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { reactorPath } from '../userdir';

/** The lock file: `REACTOR_LOCK_FILE`, else `~/.xe/reactor/host.lock`. @req FR:reactor/sweep-driver/run.lock */
export const lockFile = (env: NodeJS.ProcessEnv = process.env): string => env.REACTOR_LOCK_FILE || reactorPath('host.lock');

/** True while a process with this pid runs. A process of another user answers EPERM, which still means it runs. */
export const pidAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};

export interface HostLock {
  /** Takes the lock, or answers false while another live host holds it. Safe to call again. */
  take(): boolean;
  /** The pid that holds the lock, when it is readable. */
  holder(): number | undefined;
  /** Frees the lock when this host holds it. */
  release(): void;
}

/** When a process started, in ms since the epoch, or undefined when it cannot be read. @req FR:reactor/sweep-driver/run.lock.safe */
export function procStartOf(pid: number): number | undefined {
  if (pid === process.pid) return Math.round(Date.now() - process.uptime() * 1000);
  if (process.platform === 'win32') return undefined;
  try { const t = Date.parse(execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 }).trim()); return Number.isFinite(t) ? t : undefined; } catch { return undefined; }
}
/** The start of one process may differ this much between two readings. */
const START_SLACK_MS = 10_000;
const sleepSync = (ms: number): void => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait */ } };

/**
 * @req FR:reactor/sweep-driver/run.lock
 * @req FR:reactor/sweep-driver/run.lock.safe
 * @req FR:reactor/sweep-driver/run.lock.stale
 */
export function createLock({ file, pid = process.pid, alive = pidAlive, now = () => new Date(), startOf = procStartOf, settle = () => sleepSync(25) }: { file: string; pid?: number; alive?: (pid: number) => boolean; now?: () => Date; startOf?: (pid: number) => number | undefined; settle?: () => void }): HostLock {
  /** The lock as written. An empty file is read again, since a writer may be mid-write; only then is it no lock. */
  const readLock = (): { pid?: number; procStart?: number } | undefined => {
    for (let i = 0; i < 4; i++) {
      let text = '';
      try { text = readFileSync(file, 'utf8'); } catch { return undefined; }
      if (text.trim()) { try { const j = JSON.parse(text) as { pid?: unknown; procStart?: unknown }; return { ...(typeof j.pid === 'number' && Number.isInteger(j.pid) && j.pid > 0 ? { pid: j.pid } : {}), ...(typeof j.procStart === 'number' ? { procStart: j.procStart } : {}) }; } catch { return undefined; } }
      if (i < 3) settle();
    }
    return undefined;
  };
  const read = (): number | undefined => readLock()?.pid;
  /** True while the pid runs and is the process that wrote the lock, not another that took its pid later. */
  const holds = (j: { pid?: number; procStart?: number } | undefined): boolean => {
    if (j?.pid === undefined || !alive(j.pid)) return false;
    if (j.procStart === undefined) return true;
    const s = startOf(j.pid);
    return s === undefined || Math.abs(s - j.procStart) <= START_SLACK_MS;
  };
  const create = (): boolean => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const body = JSON.stringify({ pid, startedAt: now().toISOString(), ...(startOf(pid) !== undefined ? { procStart: startOf(pid) } : {}) });
      // The file is written whole in a temp file, then linked into place: it never exists empty. @req FR:reactor/sweep-driver/run.lock.safe
      const tmp = `${file}.${pid}.tmp`;
      writeFileSync(tmp, body, { mode: 0o600 });
      try { linkSync(tmp, file); return true; } catch (e) {
        const c = (e as NodeJS.ErrnoException).code;
        if (c === 'EEXIST') return false;
        // A file system with no links falls back to the exclusive create.
        const fd = openSync(file, 'wx', 0o600);
        try { writeSync(fd, body); } finally { closeSync(fd); }
        return true;
      } finally { try { unlinkSync(tmp); } catch { /* gone */ } }
    } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
  };
  return {
    take() {
      if (create()) return true;
      const j = readLock();
      if (j?.pid === pid) return true;
      if (holds(j)) return false;
      // The holder is gone, or the file is not a lock: take it over.
      try { unlinkSync(file); } catch { /* another host took it first */ }
      return create();
    },
    holder: read,
    release() { if (read() === pid) { try { unlinkSync(file); } catch { /* gone already */ } } },
  };
}
