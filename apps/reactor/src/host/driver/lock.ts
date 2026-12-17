/**
 * The host lock: one driver per user, so two hosts never claim the same requests.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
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

/**
 * @req FR:reactor/sweep-driver/run.lock
 * @req FR:reactor/sweep-driver/run.lock.stale
 */
export function createLock({ file, pid = process.pid, alive = pidAlive, now = () => new Date() }: { file: string; pid?: number; alive?: (pid: number) => boolean; now?: () => Date }): HostLock {
  const read = (): number | undefined => {
    try { const p = (JSON.parse(readFileSync(file, 'utf8')) as { pid?: unknown }).pid; return typeof p === 'number' && Number.isInteger(p) && p > 0 ? p : undefined; } catch { return undefined; }
  };
  const create = (): boolean => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const fd = openSync(file, 'wx', 0o600);
      try { writeSync(fd, JSON.stringify({ pid, startedAt: now().toISOString() })); } finally { closeSync(fd); }
      return true;
    } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
  };
  return {
    take() {
      if (create()) return true;
      const owner = read();
      if (owner === pid) return true;
      if (owner !== undefined && alive(owner)) return false;
      // The holder is gone, or the file is not a lock: take it over.
      try { unlinkSync(file); } catch { /* another host took it first */ }
      return create();
    },
    holder: read,
    release() { if (read() === pid) { try { unlinkSync(file); } catch { /* gone already */ } } },
  };
}
