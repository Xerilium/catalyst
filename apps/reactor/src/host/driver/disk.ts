/**
 * The size of Reactor's own folders, measured with `du` under four rules: one scan at a time, a hard time limit that kills the child, the last good value kept, and no scan on the owner's wait.
 * @req FR:reactor/sweep-driver/monitor.storage.scan
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { sep } from 'node:path';

/** A scan that runs longer than this is killed. */
export const SCAN_TIMEOUT_MS = 20_000;
/** A measured value is kept this long before a scan runs again. */
export const SCAN_FRESH_MS = 10 * 60_000;

export interface DiskDeps {
  /** Runs `du -sk dirs` and answers its output; kills the child at the time limit. `child` is told the process, so it can be killed at exit. */
  du?: (dirs: string[], timeoutMs: number, child: (c: ChildProcess) => void) => Promise<string>;
  now?: () => number;
  log?: (event: string, fields: Record<string, unknown>) => void;
  timeoutMs?: number;
  freshMs?: number;
  /** The longest a caller waits for a first scan; the scan goes on after it. */
  waitMs?: number;
}

const realDu = (dirs: string[], timeoutMs: number, child: (c: ChildProcess) => void): Promise<string> =>
  new Promise((ok, no) => {
    const c = execFile('du', ['-sk', ...dirs], { timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 1 << 20 }, (e, out) => {
      // du exits non-zero when it cannot read one file, but its sizes still count.
      if (e && (e as { killed?: boolean }).killed) no(new Error('The scan took too long and was stopped.')); else ok(String(out));
    });
    child(c);
  });

const sumKB = (out: string): number => out.split('\n').reduce((a, l) => a + (Number(/^(\d+)/.exec(l)?.[1]) || 0), 0);

/**
 * Answers the size of folders in KB. A fresh value answers at once; a stale one answers at once and a scan refreshes it in the background; the first call waits for its scan.
 */
export function createDiskMeter(d: DiskDeps = {}) {
  const du = d.du ?? realDu;
  const now = d.now ?? Date.now;
  const timeoutMs = d.timeoutMs ?? SCAN_TIMEOUT_MS;
  const fresh = d.freshMs ?? SCAN_FRESH_MS;
  const values = new Map<string, { kb: number; at: number }>();
  const live = new Set<ChildProcess>();
  /** The one scan in flight; a later scan waits for it. */
  let lane: Promise<unknown> = Promise.resolve();
  const inflight = new Map<string, Promise<number>>();

  const scan = (key: string, dirs: string[]): Promise<number> => {
    const have = inflight.get(key);
    if (have) return have;
    const p = lane.then(async () => {
      const t0 = now();
      try {
        const kb = sumKB(await du(dirs, timeoutMs, (c) => { live.add(c); c.once('exit', () => live.delete(c)); }));
        values.set(key, { kb, at: now() });
        d.log?.('driver.disk', { ms: now() - t0, dirs: dirs.length, outcome: 'done' });
        return kb;
      } catch (e) {
        // The last good value stays; the next call tries again after the fresh time.
        // With no value yet, an unknown size counts as 0, and the next scan waits for the fresh time, so a slow folder is never scanned over and over.
        const prev = values.get(key);
        values.set(key, { kb: prev?.kb ?? 0, at: now() });
        d.log?.('driver.disk', { ms: now() - t0, dirs: dirs.length, outcome: 'failed', error: e instanceof Error ? e.message : String(e) });
        return prev?.kb ?? 0;
      } finally { inflight.delete(key); }
    });
    lane = p.catch(() => undefined);
    inflight.set(key, p);
    return p;
  };

  return {
    /** The size of the folders in KB. */
    async kb(dirs: string[]): Promise<number> {
      const there = dirs.filter((x) => existsSync(x));
      if (!there.length || process.platform === 'win32') return 0;
      const key = there.join('\n');
      const v = values.get(key);
      if (v && now() - v.at < fresh) return v.kb;
      if (v) { void scan(key, there); return v.kb; }
      // A first scan never holds the caller past the budget: the size is unknown for now, and the scan goes on. @req FR:reactor/sweep-driver/monitor.storage.scan
      const first = scan(key, there);
      return Promise.race([first, new Promise<number>((res) => { const h = setTimeout(() => res(0), d.waitMs ?? 2000); h.unref?.(); void first.then(() => clearTimeout(h), () => clearTimeout(h)); })]);
    },
    /** Kills each scan still running: the host calls it at exit, so no `du` outlives the app. */
    killAll(): number { let n = 0; for (const c of live) { try { c.kill('SIGKILL'); n++; } catch { /* gone */ } } live.clear(); return n; },
    running: () => live.size,
  };
}

/**
 * Stops the scans an earlier instance left behind: a `du -sk` of only Reactor's own folders whose parent is init. Nothing else is touched.
 * @req FR:reactor/sweep-driver/monitor.storage.scan
 */
export function cleanOrphanScans(home: string, o: { ps?: () => string; kill?: (pid: number) => void } = {}): number[] {
  if (process.platform === 'win32') return [];
  let table = '';
  try { table = (o.ps ?? (() => execSync('ps -axo pid=,ppid=,command=', { encoding: 'utf8', timeout: 5000 })))(); } catch { return []; }
  const own = home.endsWith(sep) ? home : home + sep;
  const out: number[] = [];
  for (const line of table.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+du\s+-sk\s+(.+)$/.exec(line);
    if (!m || m[2] !== '1') continue;
    const paths = m[3]!.trim().split(/\s+/);
    if (!paths.length || !paths.every((p) => p.startsWith(own))) continue;
    out.push(Number(m[1]));
    try { (o.kill ?? ((pid) => process.kill(pid, 'SIGKILL')))(Number(m[1])); } catch { /* gone */ }
  }
  return out;
}
