/**
 * The size of Reactor's own folders, measured with `du` under four rules: one scan at a time, a hard time limit that kills the child, the last good value kept, and no scan on the owner's wait.
 * A folder too big for one scan is measured child by child.
 * @req FR:reactor/sweep-driver/monitor.storage.scan
 * @req FR:reactor/sweep-driver/monitor.storage.scan.children
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { execSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { SCAN_CHILD_FRESH_MS, SCAN_TIMEOUT_MS, SCAN_FRESH_MS } from '../limits';
import { PS_LOOKUP_MS } from '../limits';
export { SCAN_TIMEOUT_MS, SCAN_FRESH_MS };
/** The limit of the one scan the size cleanup waits for. It runs in the background, so a large folder can finish. */
const REAL_SCAN_TIMEOUT_MS = 10 * 60_000;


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
  /** `mtime` is set for a child of a big folder. */
  const values = new Map<string, { kb: number; at: number; mtime?: number }>();
  const live = new Set<ChildProcess>();
  /** The one scan in flight; a later scan waits for it. */
  let lane: Promise<unknown> = Promise.resolve();
  const inflight = new Map<string, Promise<number>>();
  /** The folders that one scan cannot finish. */
  const big = new Set<string>();
  let stopped = false;

  /** One `du` in its turn; it throws at the time limit. */
  const measure = (dirs: string[], limit = timeoutMs): Promise<number> => {
    const p = lane.then(async () => sumKB(await du(dirs, limit, (c) => { live.add(c); c.once('exit', () => live.delete(c)); })));
    lane = p.catch(() => undefined);
    return p;
  };
  const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

  const whole = async (key: string, dirs: string[]): Promise<number> => {
    const t0 = now();
    try {
      const kb = await measure(dirs);
      values.set(key, { kb, at: now() });
      d.log?.('driver.disk', { ms: now() - t0, dirs: dirs.length, outcome: 'done' });
      return kb;
    } catch (e) {
      // The last good value stays. With no value yet, an unknown size counts as 0.
      // A single folder is then scanned child by child. No scan runs again before the fresh time, so a slow folder is never scanned over and over.
      const prev = values.get(key);
      const split = dirs.length === 1 && !big.has(key) && childrenOf(key).length > 0;
      if (split) big.add(key);
      values.set(key, { kb: prev?.kb ?? 0, at: now() });
      d.log?.('driver.disk', { ms: now() - t0, dirs: dirs.length, outcome: 'failed', error: why(e) });
      return prev?.kb ?? 0;
    }
  };

  const childrenOf = (dir: string): string[] => { try { return readdirSync(dir).sort().map((n) => join(dir, n)); } catch { return []; } };

  /** Each child is one scan, so other scans take their turn between them. The total is kept only when the pass is over, so no caller sees a part of it. */
  // @req FR:reactor/sweep-driver/monitor.storage.scan.children
  const perChild = async (dir: string): Promise<number> => {
    const t0 = now();
    let total = 0, failed = 0;
    const names = childrenOf(dir);
    for (const p of names) {
      if (stopped) return values.get(dir)?.kb ?? 0;
      let mtime: number;
      try { mtime = lstatSync(p).mtimeMs; } catch { continue; }
      const v = values.get(p);
      // A child that did not change is not measured again for a day.
      if (v && v.mtime === mtime && now() - v.at < SCAN_CHILD_FRESH_MS) { total += v.kb; continue; }
      let kb = v?.kb ?? 0;
      try { kb = await measure([p]); } catch { failed++; }
      values.set(p, { kb, at: now(), mtime });
      total += kb;
    }
    values.set(dir, { kb: total, at: now() });
    d.log?.('driver.disk', { ms: now() - t0, dirs: 1, children: names.length, ...(failed ? { failed } : {}), outcome: 'done' });
    return total;
  };

  const scan = (key: string, dirs: string[]): Promise<number> => {
    const have = inflight.get(key);
    if (have) return have;
    const p = (big.has(key) ? perChild(key) : whole(key, dirs)).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  /** Sizes from one whole scan; `kb` is absent after a failed one. */
  const real = new Map<string, { kb?: number; at: number }>();

  return {
    /** The measured size in KB from one `du`, or undefined when it cannot be known. The caller waits for the scan. @req FR:reactor/sweep-driver/run.worktree.size.real */
    async exact(dirs: string[]): Promise<number | undefined> {
      const there = dirs.filter((x) => existsSync(x));
      if (!there.length) return 0;
      if (process.platform === 'win32') return undefined;
      const key = there.join('\n');
      const v = real.get(key);
      if (v && now() - v.at < fresh) return v.kb;
      try {
        const kb = await measure(there, REAL_SCAN_TIMEOUT_MS);
        real.set(key, { kb, at: now() });
        values.set(key, { kb, at: now() });
      } catch (e) {
        real.set(key, { at: now() });
        d.log?.('driver.disk', { dirs: there.length, outcome: 'failed', error: why(e) });
      }
      return real.get(key)!.kb;
    },
    /** Lowers the kept size of a folder after a removal inside it. @req FR:reactor/sweep-driver/run.worktree.size.real */
    less(dirs: string[], kb: number): void {
      const key = dirs.join('\n');
      for (const v of [values.get(key), real.get(key)]) if (v?.kb !== undefined) v.kb = Math.max(0, v.kb - kb);
    },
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
    killAll(): number { stopped = true; let n = 0; for (const c of live) { try { c.kill('SIGKILL'); n++; } catch { /* gone */ } } live.clear(); return n; },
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
  try { table = (o.ps ?? (() => execSync('ps -axo pid=,ppid=,command=', { encoding: 'utf8', timeout: PS_LOOKUP_MS })))(); } catch { return []; }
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
