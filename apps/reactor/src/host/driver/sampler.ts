/**
 * The sampler: machine load from `node:os`, and the process tree of each run from one `ps` call (macOS, Linux) or one CIM query (Windows).
 */
import { execFile } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import * as nodeOs from 'node:os';
import { etimeSeconds, inventoryOf, type InventoryQuery } from './inventory';
import type { Server, Session, Usage } from './types';
import { familyOf, parseLsof, parseNetstat, summarize, UNREADABLE } from './usage';

/** @req FR:reactor/sweep-driver/governor.sample */
export interface Sampler {
  /** CPU and memory of the machine, in percent. The first call measures since boot. */
  machine(): Promise<{ cpu: number; mem: number }>;
  /** The figures of the tree under each pid. A pid with no figures is left out. @req FR:reactor/sweep-driver/governor.tree.fail */
  tree(pids: number[], serverPattern: RegExp): Promise<Map<number, TreeStat>>;
  /** What uses the machine, from the same process list read as `tree`. @req FR:reactor/sweep-driver/governor.top */
  usage?(q: UsageQuery): Promise<Usage>;
  /** The sessions and the dev servers, from the same process list read. @req FR:reactor/sweep-driver/view.sessions */
  inventory?(q: Omit<InventoryQuery, 'listening' | 'folders' | 'cores' | 'now'>): Promise<{ sessions: Session[]; servers: Server[] }>;
}
export interface UsageQuery { runPids: number[]; hostPid?: number; pattern: RegExp; /** How many groups to rank; 3 by default. */ top?: number; /** Adds the Reactor group after the top ones. @req FR:reactor/sweep-driver/governor.top.reactor */ withReactor?: boolean; /** The root pid and the PR key of each run. */ runs?: { pid: number; key: string }[] }
export interface TreeStat { cpu?: number; memMB?: number; servers: number }
export interface ProcRow { pid: number; ppid: number; cpu?: number; memMB?: number; cmd: string; /** Seconds since the process started. @req FR:reactor/sweep-driver/view.sessions.age */ etimeS?: number }
export type CpuTimes = { idle: number; total: number }[];

/** @req FR:reactor/sweep-driver/governor.tree.server */
export const DEFAULT_SERVER_PATTERN = /\b(vite|webpack-dev-server|next dev|nuxt dev|npm run dev|pnpm dev|yarn dev|http-server|uvicorn|flask run|rails s|dotnet watch)\b/i;

const round = (n: number) => Math.round(n * 10) / 10;

/** @req FR:reactor/sweep-driver/governor.sample.cpu */
export function cpuPercent(prev: CpuTimes, next: CpuTimes): number {
  let idle = 0, total = 0;
  next.forEach((c, i) => { const p = prev[i] ?? { idle: 0, total: 0 }; idle += c.idle - p.idle; total += c.total - p.total; });
  return total > 0 ? round(Math.min(100, Math.max(0, (1 - idle / total) * 100))) : 0;
}

/** @req FR:reactor/sweep-driver/governor.tree.mac */
export function parsePs(text: string): ProcRow[] {
  const out: ProcRow[] = [];
  for (const line of text.split('\n')) {
    // The `etime` column is there when the call asks for it. @req FR:reactor/sweep-driver/view.sessions.age
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(?:((?:\d+-)?(?:\d+:)?\d+:\d+)\s+)?(.*)$/.exec(line) ?? /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)()\s*$/.exec(line);
    const e = m?.[5] ? etimeSeconds(m[5]) : undefined;
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), cpu: Number(m[3]), memMB: Math.round(Number(m[4]) / 1024), cmd: (m[6] ?? '').trim(), ...(e !== undefined ? { etimeS: e } : {}) });
  }
  return out;
}

/** The age of a Windows process from its `CreationDate`, as PowerShell writes it: `/Date(ms)/` or an ISO time. @req FR:reactor/sweep-driver/view.sessions.age */
function winStart(v: unknown, now: number): { etimeS?: number } {
  const ms = typeof v === 'string' ? (/\/Date\((\d+)\)\//.exec(v)?.[1] ? Number(/\/Date\((\d+)\)\//.exec(v)![1]) : Date.parse(v)) : NaN;
  return Number.isFinite(ms) && ms <= now ? { etimeS: Math.round((now - ms) / 1000) } : {};
}

/** @req FR:reactor/sweep-driver/governor.tree.windows
 * @req FR:reactor/sweep-driver/governor.tree.windows.mem */
export function parseWin(text: string, now = Date.now()): ProcRow[] {
  try {
    const x: unknown = JSON.parse(text);
    const list = Array.isArray(x) ? x : x && typeof x === 'object' ? [x] : [];
    return list.flatMap((p: Record<string, unknown>) => (typeof p.ProcessId === 'number' && typeof p.ParentProcessId === 'number'
      ? [{ pid: p.ProcessId, ppid: p.ParentProcessId, ...(typeof p.WorkingSetSize === 'number' ? { memMB: Math.round(p.WorkingSetSize / 1048576) } : {}), cmd: typeof p.CommandLine === 'string' ? p.CommandLine : typeof p.Name === 'string' ? p.Name : '', ...winStart(p.CreationDate, now) }]
      : []));
  } catch { return []; }
}

/**
 * The sum over a process and its descendants, or undefined when the process is not in the list.
 * @req FR:reactor/sweep-driver/governor.tree
 * @req FR:reactor/sweep-driver/view.sessions.figures.cost
 */
export function treeStats(rows: ProcRow[], root: number, pattern: RegExp): TreeStat | undefined {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  if (!byPid.has(root)) return undefined;
  const kids = new Map<number, ProcRow[]>();
  for (const r of rows) { const k = kids.get(r.ppid); if (k) k.push(r); else kids.set(r.ppid, [r]); }
  const seen = new Set<number>([root]);
  const queue = [root];
  const tree: ProcRow[] = [];
  for (let i = 0; i < queue.length; i++) {
    const pid = queue[i]!;
    const row = byPid.get(pid);
    if (row) tree.push(row);
    for (const k of kids.get(pid) ?? []) if (!seen.has(k.pid)) { seen.add(k.pid); queue.push(k.pid); }
  }
  const sum = (f: (r: ProcRow) => number | undefined) => (tree.some((r) => f(r) !== undefined) ? tree.reduce((a, r) => a + (f(r) ?? 0), 0) : undefined);
  const cpu = sum((r) => r.cpu);
  const memMB = sum((r) => r.memMB);
  return { ...(cpu !== undefined ? { cpu: round(cpu) } : {}), ...(memMB !== undefined ? { memMB } : {}), servers: tree.filter((r) => pattern.test(r.cmd)).length };
}

export type Exec = (cmd: string, args: string[]) => Promise<string>;
const realExec: Exec = (cmd, args) => new Promise((ok, no) => { execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: 10_000, windowsHide: true }, (e, out) => (e ? no(e) : ok(out))); });
type OsLike = Pick<typeof nodeOs, 'freemem' | 'totalmem'> & { cpus(): { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[] };
const timesOf = (os: OsLike): CpuTimes => os.cpus().map((c) => ({ idle: c.times.idle, total: c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq }));

export const WIN_TREE_MS = 15_000;
/** The port list costs more than `ps`, so it is read at most every 15 seconds. @req FR:reactor/sweep-driver/governor.census.server */
export const PORTS_MS = 15_000;
/** The working folder of each pid, from `lsof -Fpn`. @req FR:reactor/sweep-driver/governor.census.folder */
export function parseCwd(text: string): Map<number, string> {
  const out = new Map<number, string>();
  let pid: number | undefined;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1)) || undefined;
    else if (line.startsWith('n') && pid !== undefined) out.set(pid, line.slice(1));
  }
  return out;
}
/** The working folder of a pid on Linux, or undefined. */
const procCwd = (pid: number): string | undefined => { try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return undefined; } };

/**
 * The page size and the available pages of a `vm_stat` listing: free, inactive, and speculative. Undefined when the text is not a listing.
 * @req FR:reactor/sweep-driver/governor.sample.mem
 */
export function parseVmStat(text: string): { pageSize: number; available: number } | undefined {
  const size = /page size of (\d+) bytes/.exec(text);
  const pages = (name: string) => { const m = new RegExp(`Pages ${name}:\\s+(\\d+)`).exec(text); return m ? Number(m[1]) : undefined; };
  const free = pages('free');
  if (!size || free === undefined) return undefined;
  return { pageSize: Number(size[1]), available: free + (pages('inactive') ?? 0) + (pages('speculative') ?? 0) };
}
/** One `vm_stat` read serves the samples of this long. */
const VM_MS = 4_000;

/** The tree and the usage of one sample share one process list read. */
const ROWS_MS = 1_000;

/**
 * @req FR:reactor/sweep-driver/governor.sample
 * @req FR:reactor/sweep-driver/governor.sample.mem
 * @req NFR:reactor/sweep-driver/deps
 * @req FR:reactor/sweep-driver/governor.tree.windows.rate
 * @req FR:reactor/sweep-driver/governor.top
 * @req FR:reactor/sweep-driver/governor.top.fail
 * @req FR:reactor/sweep-driver/governor.top.windows
 * @req FR:reactor/sweep-driver/governor.census.server
 * @req FR:reactor/sweep-driver/governor.census.degrade
 * @req FR:reactor/sweep-driver/governor.census.folder
 */
export function createSampler({ os = nodeOs, exec = realExec, platform = process.platform, now = Date.now, cwdOf = procCwd }: { os?: OsLike; exec?: Exec; platform?: NodeJS.Platform; now?: () => number; /** The working folder of a pid on Linux. */ cwdOf?: (pid: number) => string | undefined } = {}): Sampler {
  let prev: CpuTimes = [];
  // `os.freemem()` on macOS leaves out the file cache, so it reads near full; `vm_stat` says what an app can take. @req FR:reactor/sweep-driver/governor.sample.mem
  let vm: { at: number; free: Promise<number | undefined> } | undefined;
  const macFree = (): Promise<number | undefined> => {
    if (!vm || now() - vm.at >= VM_MS) vm = { at: now(), free: exec('vm_stat', []).then((t) => { const p = parseVmStat(t); return p ? p.available * p.pageSize : undefined; }, () => undefined) };
    return vm.free;
  };
  // One CIM query costs about a second of CPU, so Windows reads the tree at most every 15 seconds. @req FR:reactor/sweep-driver/governor.tree.windows.rate
  let win: { at: number; rows: ReturnType<typeof parseWin> } | undefined;
  const winRows = async () => {
    if (win && now() - win.at < WIN_TREE_MS) return win.rows;
    win = { at: now(), rows: parseWin(await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,Name,CommandLine,CreationDate | ConvertTo-Json -Compress'])) };
    return win.rows;
  };
  let unix: { at: number; rows: Promise<ProcRow[]> } | undefined;
  const rows = (): Promise<ProcRow[]> => {
    if (platform === 'win32') return winRows();
    if (!unix || now() - unix.at >= ROWS_MS) {
      const p = exec('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,rss=,etime=,command=']).then(parsePs);
      unix = { at: now(), rows: p };
      p.catch(() => { if (unix?.rows === p) unix = undefined; });
    }
    return unix.rows;
  };
  let ports: { at: number; pids: Set<number> } | undefined;
  const listening = async (): Promise<Set<number>> => {
    if (ports && now() - ports.at < PORTS_MS) return ports.pids;
    let pids = new Set<number>();
    try {
      pids = platform === 'win32' ? parseNetstat(await exec('netstat', ['-ano', '-p', 'TCP'])) : parseLsof(await exec('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fp']));
    } catch { /* count servers by the pattern alone */ }
    ports = { at: now(), pids };
    return pids;
  };
  /**
   * The working folder of each session: one `lsof` call on macOS, `/proc` on Linux, none on Windows. A failed read names no folder.
   * @req FR:reactor/sweep-driver/governor.census.folder
   */
  const folders = async (list: ProcRow[], pattern: RegExp): Promise<Map<number, string>> => {
    const pids = list.filter((r) => familyOf(r.cmd, pattern).claude).map((r) => r.pid);
    if (!pids.length || platform === 'win32') return new Map();
    if (platform !== 'darwin') return new Map(pids.flatMap((p) => { const c = cwdOf(p); return c ? [[p, c] as [number, string]] : []; }));
    try { return parseCwd(await exec('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')])); } catch { return new Map(); }
  };
  return {
    async inventory(q) {
      let list: ProcRow[];
      try { list = await rows(); } catch { return { sessions: [], servers: [] }; }
      return inventoryOf(list, { ...q, listening: await listening(), folders: await folders(list, q.pattern), cores: os.cpus().length, now: now() });
    },
    async machine() {
      const next = timesOf(os);
      const cpu = cpuPercent(prev, next);
      prev = next;
      const total = os.totalmem();
      const free = (platform === 'darwin' ? await macFree() : undefined) ?? os.freemem();
      return { cpu, mem: total > 0 ? round(Math.max(0, Math.min(100, ((total - free) / total) * 100))) : 0 };
    },
    async tree(pids, pattern) {
      const out = new Map<number, TreeStat>();
      if (!pids.length) return out;
      try {
        const list = await rows();
        for (const pid of pids) { const t = treeStats(list, pid, pattern); if (t) out.set(pid, t); }
      } catch { /* an unreadable tree shows a run with no figures */ }
      return out;
    },
    async usage(q) {
      let list: ProcRow[];
      try { list = await rows(); } catch { return UNREADABLE; }
      if (!list.length) return UNREADABLE;
      return summarize(list, { pattern: q.pattern, listening: await listening(), cores: os.cpus().length, totalMB: os.totalmem() / 1048576, runPids: q.runPids, ...(q.top ? { top: q.top } : {}), ...(q.withReactor ? { withReactor: true } : {}), ...(q.runs ? { runs: q.runs } : {}), ...(q.hostPid !== undefined ? { hostPid: q.hostPid } : {}), ...(platform === 'win32' ? { memOnly: true } : {}), folders: await folders(list, q.pattern) });
    },
  };
}
