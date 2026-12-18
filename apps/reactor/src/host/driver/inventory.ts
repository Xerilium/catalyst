/**
 * The sessions and the dev servers on the machine, from one process list read, for Monitoring.
 */
import { basename, win32 } from 'node:path';
import { redact } from './errors';
import type { ProcRow } from './sampler';
import type { Server, Session, SessionKind } from './types';
import { familyOf } from './usage';

const KIND_LABEL: Record<SessionKind, string> = { desktop: 'Claude Desktop', cli: 'CLI', reactor: 'Reactor run', cloud: 'Cloud', other: 'Other' };
/** A tree that uses at least this much of the machine, in percent, is active. @req FR:reactor/sweep-driver/view.sessions.status */
const ACTIVE_CPU = 1;
/** The longest command line a session carries. @req FR:reactor/sweep-driver/view.sessions.run */
const COMMAND_MAX = 300;
/** The Claude desktop app, on macOS or Windows. */
const DESKTOP = /[/\\]Claude\.app[/\\]|[/\\]Claude[/\\]Claude\.exe|\bclaude-desktop\b|--entrypoint[= ]desktop/i;

/**
 * The seconds of a `ps` `etime`: `[[dd-]hh:]mm:ss`. Undefined when the text is not one.
 * @req FR:reactor/sweep-driver/view.sessions.age
 */
export function etimeSeconds(t: string): number | undefined {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(t.trim());
  return m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : undefined;
}

/** The last folder name of a path, on any OS. */
export const folderName = (p: string): string => (/^[A-Za-z]:[\\/]|\\/.test(p) ? win32.basename(p) : basename(p));

export interface InventoryQuery {
  /** The root pid, the run id, and the PR key of each run of Reactor. */
  runs: { pid: number; id: string; key: string }[];
  hostPid?: number;
  pattern: RegExp;
  /** The pids that listen on a TCP port. */
  listening: Set<number>;
  /** The working folder of each session pid, when the host can read it. */
  folders: Map<number, string>;
  cores: number;
  now: number;
}

/**
 * @req FR:reactor/sweep-driver/view.sessions
 * @req FR:reactor/sweep-driver/view.sessions.name
 * @req FR:reactor/sweep-driver/view.sessions.kind
 * @req FR:reactor/sweep-driver/view.sessions.age
 * @req FR:reactor/sweep-driver/view.sessions.status
 * @req FR:reactor/sweep-driver/view.sessions.stop
 * @req FR:reactor/sweep-driver/view.servers
 * @req FR:reactor/sweep-driver/view.sessions.run
 * @req FR:reactor/sweep-driver/view.sessions.figures
 * @req FR:reactor/sweep-driver/view.sessions.figures.cost
 */
export function inventoryOf(rows: ProcRow[], q: InventoryQuery): { sessions: Session[]; servers: Server[] } {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const kids = new Map<number, ProcRow[]>();
  for (const r of rows) { const k = kids.get(r.ppid); if (k) k.push(r); else kids.set(r.ppid, [r]); }
  const fam = new Map(rows.map((r) => [r.pid, familyOf(r.cmd, q.pattern)]));
  /** The parent chain of a pid, nearest first, with no loop. */
  const up = (pid: number): ProcRow[] => {
    const out: ProcRow[] = [];
    const seen = new Set<number>([pid]);
    let cur = byPid.get(byPid.get(pid)?.ppid ?? -1);
    while (cur && !seen.has(cur.pid)) { out.push(cur); seen.add(cur.pid); cur = byPid.get(cur.ppid); }
    return out;
  };
  const tree = (pid: number): ProcRow[] => {
    const out: ProcRow[] = [];
    const seen = new Set<number>();
    const queue = [pid];
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i]!;
      if (seen.has(p)) continue;
      seen.add(p);
      const r = byPid.get(p);
      if (r) out.push(r);
      for (const k of kids.get(p) ?? []) queue.push(k.pid);
    }
    return out;
  };
  // Percent of one core over the whole tree, as Activity Monitor shows it.
  const cpuOf = (t: ProcRow[]) => Math.round(t.reduce((a, r) => a + (r.cpu ?? 0), 0) * 10) / 10;
  const busy = (cpu: number) => cpu / Math.max(1, q.cores) >= ACTIVE_CPU;
  const memOf = (t: ProcRow[]) => t.reduce((a, r) => a + (r.memMB ?? 0), 0);
  const startOf = (r: ProcRow) => new Date(q.now - (r.etimeS ?? 0) * 1000).toISOString();
  const runOf = new Map(q.runs.map((r) => [r.pid, r]));
  const hostTree = new Set(q.hostPid !== undefined ? tree(q.hostPid).map((r) => r.pid) : []);

  // A session is a Claude Code process whose parent is not one: its helpers belong to it.
  const roots = rows.filter((r) => fam.get(r.pid)?.claude && !fam.get(r.ppid)?.claude);
  const sessions: Session[] = roots.map((r) => {
    const t = tree(r.pid);
    const run = runOf.get(r.pid) ?? up(r.pid).map((a) => runOf.get(a.pid)).find(Boolean);
    const reactor = !!run || hostTree.has(r.pid);
    const kind: SessionKind = reactor ? 'reactor' : up(r.pid).some((a) => DESKTOP.test(a.cmd)) || DESKTOP.test(r.cmd) ? 'desktop' : /\bclaude(\.exe|\.cmd)?\b/i.test(r.cmd) ? 'cli' : 'other';
    const dir = q.folders.get(r.pid);
    const cpu = cpuOf(t);
    return {
      id: run ? run.id : `pid:${r.pid}`,
      name: run ? run.key : dir ? folderName(dir) : 'Claude Code',
      kind, kindLabel: KIND_LABEL[kind], folder: dir ? folderName(dir) : '',
      startedAt: startOf(r), cpu, memMB: memOf(t), status: busy(cpu) ? 'active' : 'idle',
      owner: reactor ? 'reactor' : 'outside', pid: r.pid, stoppable: reactor && !!run,
      // A run gets its command from the registry; any other session shows its own command line.
      ...(!run && r.cmd ? { command: (redact(r.cmd) ?? r.cmd).slice(0, COMMAND_MAX) } : {}),
    };
  });
  const sessionOf = new Map(sessions.map((s) => [s.pid, s]));
  // A server is a dev server process, or a runtime that listens on a port, whose parent is not one.
  const isServer = (r: ProcRow) => { const f = fam.get(r.pid); return !!f && !f.claude && (f.label === 'Dev servers' || (!!f.runtime && q.listening.has(r.pid))); };
  const servers: Server[] = rows.filter((r) => isServer(r) && !(byPid.has(r.ppid) && isServer(byPid.get(r.ppid)!)) && r.pid !== q.hostPid).map((r) => {
    const s = up(r.pid).map((a) => sessionOf.get(a.pid)).find(Boolean);
    const f = fam.get(r.pid)!;
    const prog = basename(r.cmd.trim().split(/\s+/)[0] ?? '').replace(/^"|"$/g, '');
    const t = tree(r.pid);
    return {
      pid: r.pid, command: f.stem ? `${prog} ${f.stem} …` : `${prog} …`,
      owner: s?.owner === 'reactor' || hostTree.has(r.pid) ? 'reactor' : 'outside',
      ...(s ? { sessionId: s.id } : {}), cpu: cpuOf(t), memMB: memOf(t), startedAt: startOf(r),
    };
  });
  // Reactor first. @req FR:reactor/sweep-driver/view.sessions
  sessions.sort((a, b) => (a.owner === b.owner ? b.startedAt.localeCompare(a.startedAt) : a.owner === 'reactor' ? -1 : 1));
  return { sessions, servers };
}
