/**
 * What uses the machine: the process list grouped by app family, the top consumers, and the dev servers and Claude Code sessions. Pure.
 */
import type { ProcRow } from './sampler';
import type { Consumer, Proc, Split, Usage } from './types';

export interface Family {
  label: string;
  /** A short program stem; never an argument that is not a plain file name. */
  stem?: string;
  /** A language runtime that can serve a dev site when it listens on a port. */
  runtime?: boolean;
  claude?: boolean;
}

/** The known programs, by file name in lower case. */
const KNOWN: [RegExp, string, boolean?][] = [
  [/^node$/, 'Node.js', true], [/^bun$/, 'Bun', true], [/^deno$/, 'Deno', true], [/^python[\d.]*w?$/, 'Python', true], [/^ruby$/, 'Ruby', true],
  [/^java$/, 'Java', true], [/^dotnet$/, '.NET', true], [/^php(-fpm)?$/, 'PHP', true],
  [/^chrome$/, 'Google Chrome'], [/^msedge$/, 'Microsoft Edge'], [/^firefox$/, 'Firefox'], [/^code$/, 'Visual Studio Code'], [/^electron$/, 'Electron apps'],
  [/^postgres(ql)?$/, 'PostgreSQL'], [/^mysqld$/, 'MySQL'], [/^mongod$/, 'MongoDB'], [/^redis-server$/, 'Redis'], [/^vmmem(wsl)?$/, 'WSL VM'],
];
const DOCKER = /(^|[/\\])(com\.docker\.[\w.-]+|docker[\w.-]*|vpnkit[\w.-]*|containerd[\w.-]*)$/i;
const CLAUDE_CODE = /@anthropic-ai[/\\]claude-code|claude-code[/\\]cli\.js/;
/** The npm command run by Node.js or Bun, such as `node /opt/homebrew/bin/claude`. */
const CLAUDE_SCRIPT = /^\S*[/\\]?(node|bun)(\.exe)?\s+(\S*[/\\])?claude(\.js|\.cmd)?(\s|$)/i;
/** A stem is a plain file name; a longer word can be a token, so it is dropped. */
const SAFE_STEM = /^[\w.@-]{1,24}$/;

/**
 * A full path whose folders may hold spaces, such as `/Users/me/Library/Application Support/x/claude`: each folder ends at a slash,
 * and the file name ends at the first space. A word after a space that starts with `-` or a slash is an argument, not a folder.
 */
const SPACED_PATH = /^(?:[A-Za-z]:)?(?:[/\\](?:[^\s/\\]+(?: [^\s/\\-][^\s/\\]*)*))*[/\\][^\s/\\]+(?=\s|$)/;

/**
 * The program of a command line: the quoted path on Windows, a full path that may hold spaces, else the first word.
 * @req FR:reactor/sweep-driver/governor.census.session
 */
function programOf(cmd: string): string {
  const c = cmd.trim();
  if (c.startsWith('"')) { const end = c.indexOf('"', 1); return end > 0 ? c.slice(1, end) : c.slice(1); }
  const spaced = /^(?:[A-Za-z]:)?[/\\]/.test(c) ? SPACED_PATH.exec(c)?.[0] : undefined;
  return spaced ?? c.split(/\s+/)[0] ?? '';
}
const baseOf = (path: string): string => path.split(/[/\\]/).pop()!.replace(/\.exe$/i, '');

/**
 * The app of one command line. It answers app names and short stems only, never the arguments.
 * @req FR:reactor/sweep-driver/governor.top.group
 * @req FR:reactor/sweep-driver/governor.top.private
 */
export function familyOf(cmd: string, pattern: RegExp): Family {
  const prog = programOf(cmd);
  const base = baseOf(prog);
  if (!base) return { label: 'Unknown' };
  // The Claude app and the Claude Code command are one family; only the command is a session. @req FR:reactor/sweep-driver/governor.census.session
  if (base === 'claude' || CLAUDE_CODE.test(cmd) || CLAUDE_SCRIPT.test(cmd)) return { label: 'Claude', claude: true };
  if (/^claude\b/i.test(base) || /[/\\]Claude\.app[/\\]/.test(cmd)) return { label: 'Claude' };
  if (DOCKER.test(base) || /Docker\.app[/\\]|Docker Desktop/i.test(cmd)) return { label: 'Docker' };
  const served = pattern.exec(cmd);
  if (served) { const stem = served[0].split(/\s+/)[0]!; return { label: 'Dev servers', ...(SAFE_STEM.test(stem) ? { stem } : {}) }; }
  // A macOS app: the outer bundle names it, so a helper groups with its app.
  const app = /\/([^/]+?)\.app\//.exec(cmd);
  if (app) return { label: app[1]! };
  const known = KNOWN.find(([re]) => re.test(base.toLowerCase()));
  if (known) {
    if (!known[2]) return { label: known[1] };
    // A runtime names its script: the first argument that is no flag, by file name.
    const c = cmd.trim();
    const rest = c.startsWith('"') ? c.slice(c.indexOf('"', 1) + 1) : c.slice(prog.length);
    const words = rest.trim().split(/\s+/);
    const at = words.findIndex((a) => a && !a.startsWith('-'));
    // A full path may hold spaces, so the script ends where the path ends.
    const tail = at < 0 ? '' : words.slice(at).join(' ');
    const arg = /^(?:[A-Za-z]:)?[/\\]/.test(tail) ? (SPACED_PATH.exec(tail)?.[0] ?? words[at]) : words[at];
    const stem = arg ? baseOf(arg) : '';
    return { label: known[1], ...(SAFE_STEM.test(stem) ? { stem } : {}), runtime: true };
  }
  return { label: base.slice(0, 32) };
}

/** The pids that listen on a TCP port, from `lsof -Fp`. @req FR:reactor/sweep-driver/governor.census.server */
export function parseLsof(text: string): Set<number> {
  const out = new Set<number>();
  for (const line of text.split('\n')) { const m = /^p(\d+)$/.exec(line.trim()); if (m) out.add(Number(m[1])); }
  return out;
}

/** The pids that listen on a TCP port, from `netstat -ano -p TCP`. @req FR:reactor/sweep-driver/governor.census.server */
export function parseNetstat(text: string): Set<number> {
  const out = new Set<number>();
  for (const line of text.split('\n')) { const m = /^\s*TCP\s+\S+\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line); if (m) out.add(Number(m[1])); }
  return out;
}

/**
 * The folder of the app of the host: its bundle on macOS, else the folder of its program. A helper of the app starts with it.
 * @req FR:reactor/sweep-driver/governor.top.group.reactor
 */
export function appOf(cmd: string | undefined): string | undefined {
  if (!cmd) return undefined;
  const bundle = /^.*?\.app[/\\]/.exec(cmd);
  if (bundle) return bundle[0];
  // A Windows program path may have spaces; its `.exe` ends it.
  const win = /^"?([^"]*?[\\/])[^\\/"]*\.exe\b/i.exec(cmd);
  if (win) return win[1];
  const exe = cmd.trim().split(/\s+/)[0] ?? '';
  const cut = Math.max(exe.lastIndexOf('/'), exe.lastIndexOf('\\'));
  return cut > 0 ? exe.slice(0, cut + 1) : undefined;
}

/** Every pid under the roots, the roots included. */
function under(rows: ProcRow[], roots: number[]): Set<number> {
  const kids = new Map<number, number[]>();
  for (const r of rows) { const k = kids.get(r.ppid); if (k) k.push(r.pid); else kids.set(r.ppid, [r.pid]); }
  const seen = new Set<number>();
  const pids = new Set(rows.map((r) => r.pid));
  // One pass: the list grows as it is read. @req FR:reactor/sweep-driver/view.sessions.figures.cost
  const queue = roots.filter((p) => pids.has(p));
  for (let i = 0; i < queue.length; i++) { const p = queue[i]!; if (seen.has(p)) continue; seen.add(p); for (const k of kids.get(p) ?? []) queue.push(k); }
  return seen;
}

export interface SummaryInput {
  pattern: RegExp;
  /** The pids that listen on a TCP port. */
  listening: Set<number>;
  cores: number;
  totalMB: number;
  /** The pids of the runs. */
  runPids: number[];
  /** The pid of the host. */
  hostPid?: number;
  /** True on Windows, where the list has memory only. */
  memOnly?: boolean;
  /** How many groups to rank; 3 by default. */
  top?: number;
  /** Adds the Reactor group after the top ones when it is not among them. @req FR:reactor/sweep-driver/governor.top.reactor */
  withReactor?: boolean;
  /** The root pid and the PR key of each run, to name the run of a session or a server. */
  runs?: { pid: number; key: string }[];
  /** The working folder of each session, by pid, as read; only its last name is answered. @req FR:reactor/sweep-driver/governor.census.folder */
  folders?: Map<number, string>;
}

/** The last folder name of a path, or undefined. It never answers the rest of the path. @req FR:reactor/sweep-driver/governor.census.folder */
export function folderName(path: string | undefined): string | undefined {
  const name = path?.replace(/[/\\]+$/, '').split(/[/\\]/).pop()?.trim();
  return name ? name.slice(0, 64) : undefined;
}

/** The friendlier of two names of one group: a name with capitals wins over one without. @req FR:reactor/sweep-driver/governor.top.group.case */
const friendlier = (a: string, b: string): string => (/[A-Z]/.test(a) || !/[A-Z]/.test(b) ? a : b);

/** The program and the stem of a command, with `…` for the rest. It never answers an argument. @req FR:reactor/sweep-driver/governor.top.private */
function commandText(cmd: string, f: Family): string {
  const prog = programOf(cmd);
  const base = baseOf(prog).slice(0, 32);
  const words = [SAFE_STEM.test(base) ? base : f.label, ...(f.stem && f.stem !== base ? [f.stem] : [])];
  const c = cmd.trim();
  const rest = c.startsWith('"') ? c.slice(c.indexOf('"', 1) + 1) : c.slice(prog.length);
  return `${words.join(' ')}${rest.trim() ? ' …' : ''}`;
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Groups the processes by app and ranks the top groups by memory and by CPU. A group counts the processes that Reactor started:
 * the tree of a run or of the host. It counts the dev servers and the Claude Code sessions too, by Reactor and other.
 * @req FR:reactor/sweep-driver/governor.top
 * @req FR:reactor/sweep-driver/governor.top.figures
 * @req FR:reactor/sweep-driver/governor.top.windows
 * @req FR:reactor/sweep-driver/governor.census
 * @req FR:reactor/sweep-driver/governor.census.server
 * @req FR:reactor/sweep-driver/governor.census.degrade
 * @req FR:reactor/sweep-driver/governor.census.list
 * @req FR:reactor/sweep-driver/governor.census.session
 * @req FR:reactor/sweep-driver/governor.census.folder
 * @req FR:reactor/sweep-driver/governor.top.group.case
 * @req FR:reactor/sweep-driver/governor.top.group.reactor
 */
export function summarize(rows: ProcRow[], o: SummaryInput): Usage {
  const n = o.top ?? 3;
  const host = o.hostPid !== undefined ? under(rows, [o.hostPid]) : new Set<number>();
  const runs = under(rows, o.runPids);
  const byReactor = (pid: number) => runs.has(pid) || host.has(pid);
  const fam = new Map<number, Family>(rows.map((r) => [r.pid, familyOf(r.cmd, o.pattern)]));
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  // The host and the helpers of its app are Reactor, whatever the program.
  const app = appOf(o.hostPid !== undefined ? byPid.get(o.hostPid)?.cmd : undefined);
  for (const pid of host) {
    const f = fam.get(pid)!;
    const helper = !!app && (byPid.get(pid)?.cmd.startsWith(app) ?? false);
    if (pid === o.hostPid || (helper && !runs.has(pid) && !f.claude && f.label !== 'Dev servers' && !(f.runtime && o.listening.has(pid)))) fam.set(pid, { label: 'Reactor' });
  }

  // One group per name, whatever its case. @req FR:reactor/sweep-driver/governor.top.group.case
  const groups = new Map<string, Consumer & { stems: Set<string | undefined>; cpuSum?: number }>();
  for (const r of rows) {
    // All that Reactor started is its cost. @req FR:reactor/sweep-driver/governor.top.group.reactor
    const f: Family = byReactor(r.pid) ? { label: 'Reactor' } : fam.get(r.pid)!;
    const id = f.label.toLowerCase();
    const g = groups.get(id) ?? { label: f.label, procs: 0, reactor: 0, memMB: 0, memPct: 0, stems: new Set() };
    g.label = friendlier(g.label, f.label);
    g.procs++;
    if (byReactor(r.pid)) g.reactor++;
    g.memMB += r.memMB ?? 0;
    if (r.cpu !== undefined) g.cpuSum = (g.cpuSum ?? 0) + r.cpu;
    g.stems.add(f.stem);
    groups.set(id, g);
  }
  const all: Consumer[] = [...groups.values()].map(({ stems, cpuSum, ...g }) => {
    // A stem shows only when every process of the group shares it.
    const stem = stems.size === 1 ? [...stems][0] : undefined;
    return { ...g, ...(stem ? { stem } : {}), memPct: o.totalMB > 0 ? round((g.memMB / o.totalMB) * 100) : 0, ...(cpuSum !== undefined && !o.memOnly ? { cpu: round(cpuSum / Math.max(1, o.cores)) } : {}) };
  });
  // The Reactor group shows after the top ones when it is not among them. @req FR:reactor/sweep-driver/governor.top.reactor
  const reactorTail = (list: Consumer[], rest: Consumer[]) => (!o.withReactor || list.some((c) => c.label === 'Reactor') ? list : [...list, ...rest.filter((c) => c.label === 'Reactor')]);
  const mem = reactorTail([...all].sort((a, b) => b.memMB - a.memMB).slice(0, n), all);
  // The groups between the top ones and Reactor, as a count. @req FR:reactor/sweep-driver/monitor.usage.others
  const hidden = (list: Consumer[], pool: Consumer[]) => pool.filter((c) => c.label !== 'Reactor' && !list.includes(c)).length;
  const cpu = o.memOnly ? [] : reactorTail(all.filter((c) => (c.cpu ?? 0) > 0).sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0)).slice(0, n), all.filter((c) => (c.cpu ?? 0) > 0));

  // A server or a session is counted once: a child of another one is part of it.
  const isServer = (r: ProcRow) => r.pid !== o.hostPid && (fam.get(r.pid)!.label === 'Dev servers' || (!!fam.get(r.pid)!.runtime && o.listening.has(r.pid)));
  const isSession = (r: ProcRow) => !!fam.get(r.pid)!.claude;
  // The run of a pid: the nearest run root above it. @req FR:reactor/sweep-driver/governor.census.list
  const roots = new Map((o.runs ?? []).map((x) => [x.pid, x.key]));
  const runOf = (pid: number): string | undefined => {
    for (let p: number | undefined = pid, n = 0; p !== undefined && n < 64; p = byPid.get(p)?.ppid, n++) if (roots.has(p)) return roots.get(p);
    return undefined;
  };
  const listOf = (test: (r: ProcRow) => boolean): { split: Split; list: Proc[] } => {
    const split: Split = { reactor: 0, other: 0 };
    const list: Proc[] = [];
    for (const r of rows) {
      const parent = byPid.get(r.ppid);
      if (!test(r) || (parent && test(parent))) continue;
      const mine = byReactor(r.pid);
      if (mine) split.reactor++; else split.other++;
      const f = fam.get(r.pid)!;
      const run = runOf(r.pid);
      const folder = f.claude ? folderName(o.folders?.get(r.pid)) : undefined;
      list.push({ pid: r.pid, label: f.label, ...(f.stem ? { stem: f.stem } : {}), command: commandText(r.cmd, f), reactor: mine, memMB: r.memMB ?? 0, ...(r.cpu !== undefined && !o.memOnly ? { cpu: round(r.cpu / Math.max(1, o.cores)) } : {}), ...(run ? { run } : {}), ...(folder ? { folder } : {}) });
    }
    // Reactor first, then the most memory.
    list.sort((a, b) => Number(b.reactor) - Number(a.reactor) || b.memMB - a.memMB);
    return { split, list };
  };
  const servers = listOf(isServer);
  const sessions = listOf(isSession);
  const memOthers = hidden(mem, all);
  const cpuOthers = hidden(cpu, all.filter((c) => (c.cpu ?? 0) > 0));
  return { ok: true, ...(o.memOnly ? { memOnly: true } : {}), mem, cpu, memOthers, cpuOthers, servers: servers.split, sessions: sessions.split, serverList: servers.list, sessionList: sessions.list };
}

/** The answer when the process list cannot be read. @req FR:reactor/sweep-driver/governor.top.fail */
export const UNREADABLE: Usage = { ok: false, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } };
