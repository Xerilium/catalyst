/**
 * Live tests: Reactor starts the dev server of a PR in Needs live test, so the owner can test it.
 * One server runs at a time by default (`queue.agent.maxServers`), the rest wait, and a server stops when its PR leaves the group.
 * @req FR:reactor/sweep-driver/live
 * @req FR:reactor/sweep-driver/live.limit
 */
import type { PrReport, QueueList } from '@xerilium/catalyst-queue/schema';
import { repoLabel, prLabel } from '@xerilium/catalyst-queue/settings';
import type { HistoryEntry } from './driver/types';
import type { LiveSteps } from './driver/steps';

export type ServerState = 'starting' | 'running' | 'queued' | 'blocked';

/** The state of the dev server of one PR. */
export interface LiveServer { key: string; state: ServerState; url?: string; note?: string; steps?: string[]; noTestPlan?: boolean; /** When the server began to start, ISO. @req FR:reactor/sweep-driver/live.started */ startedAt?: string; /** The commit the server runs. @req FR:reactor/sweep-driver/live.restart */ head?: string; /** The AI found no UI change: the reason. @req FR:reactor/sweep-driver/live.steps.none */ noLiveTest?: string }

export interface ServerProc { pid?: number; onOutput(cb: (text: string) => void): void; onExit(cb: (code: number | null) => void): void; kill(): Promise<void> }

export interface LiveDeps {
  /** Writes a start, a stop, or a failure of a server to History. @req FR:reactor/sweep-driver/context.history.complete */
  history?: (e: HistoryEntry) => void;
  board: () => QueueList | undefined;
  values: () => Record<string, string>;
  /** The body of the PR, or undefined when it cannot be read. */
  body: (repo: string, n: number) => Promise<string | undefined>;
  /** A worktree at the head of the PR. */
  prepare: (key: string) => Promise<{ dir: string; cleanup(): Promise<void> }>;
  /** True when the owner wrote the PR in the repo itself; absent, every PR counts as the owner's. @req FR:reactor/sweep-driver/switch.untrusted.install */
  trusted?: (key: string) => Promise<boolean>;
  /** The files of the worktree: the text of a file, or undefined. */
  read: (dir: string, file: string) => string | undefined;
  /** The install of the repo's own dependencies. */
  install: (dir: string, signal?: AbortSignal) => Promise<{ ok: boolean; error?: string }>;
  /** The package manager command that runs a script of `package.json`. */
  runScript: (dir: string, script: string) => { cmd: string; args: string[] };
  spawn: (cmd: string, args: string[], cwd: string) => ServerProc;
  /** The most servers that run at once. */
  limit: () => number;
  /** How long a server may take to print its address, in ms. */
  startMs?: number;
  after: (fn: () => void, ms: number) => () => void;
  /** The clock. */
  now?: () => Date;
  log: (event: string, fields: Record<string, unknown>) => void;
  /** The steps an AI session derives when the PR body has none. With it, no server starts without steps or a reason shown. @req FR:reactor/sweep-driver/live.steps.derive */
  steps?: LiveSteps;
  /** Raises the Needs decision `No live test needed` for a PR whose diff changes no UI. @req FR:reactor/sweep-driver/live.steps.none */
  noLiveTest?: (key: string, reason: string) => void;
  /** Called when what the board shows of a server changed, so the page updates with no GitHub read. */
  changed?: () => void;
}

/** The scripts that start a dev server, in order. @req FR:reactor/sweep-driver/live.command */
export const SCRIPTS = ['dev', 'start', 'run'] as const;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?[^\s'")>\]]*/i;

/**
 * The test steps of a PR body: the checklist or list under a test heading, else any checklist.
 * @req FR:reactor/sweep-driver/live.plan
 */
export function testSteps(body: string | undefined): string[] {
  if (!body) return [];
  const lines = body.split(/\r?\n/);
  const item = (l: string) => /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/.exec(l)?.[1];
  const task = (l: string) => /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+(.+?)\s*$/.exec(l)?.[1];
  // An indented list line under a step is its sub-bullet; the step keeps it as markdown. @req FR:reactor/sweep-driver/live.steps.shape
  const indent = (l: string) => /^(\s*)/.exec(l)![1]!.length;
  const out: string[] = [];
  let inPlan = false;
  let base = -1;
  for (const l of lines) {
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    if (h) { inPlan = /\b(test(ing)?(\s+plan)?|live\s+(test|validation)|how to test|validation|verify|verification)\b/i.test(h[1]!); base = -1; continue; }
    const t = inPlan ? item(l) : undefined;
    if (!t) continue;
    if (base < 0 || indent(l) <= base) { out.push(t); base = indent(l); } else if (out.length) out[out.length - 1] += `\n- ${t}`;
  }
  if (out.length) return out;
  const flat: string[] = [];
  for (const l of lines) {
    const t = task(l);
    if (t) { flat.push(t); base = indent(l); continue; }
    const sub = flat.length ? item(l) : undefined;
    if (sub && indent(l) > base) flat[flat.length - 1] += `\n- ${sub}`;
  }
  return flat;
}

/** The run command of a repo: its own setting in the Catalyst config, else the first dev script. @req FR:reactor/sweep-driver/live.command */
export function runCommand(read: (file: string) => string | undefined): { config?: string; script?: string } {
  try {
    const c = JSON.parse(read('.xe/config/catalyst.json') ?? '{}') as { live?: { command?: unknown } };
    if (typeof c.live?.command === 'string' && c.live.command.trim()) return { config: c.live.command.trim() };
  } catch { /* a bad config is the same as none */ }
  try {
    const p = JSON.parse(read('package.json') ?? '{}') as { scripts?: Record<string, unknown> };
    const s = SCRIPTS.find((n) => typeof p.scripts?.[n] === 'string');
    if (s) return { script: s };
  } catch { /* none */ }
  return {};
}

const lc = (k: string) => k.toLowerCase();
const LIVE_GROUPS = new Set(['live', 'live-active']);

export interface Live {
  /** One pass: stops the servers of PRs that left the group and starts the next ones within the limit. */
  tick(): Promise<void>;
  stop(): Promise<void>;
  /** The state of each PR, as reports the board reads. */
  reports(): Map<string, PrReport>;
  servers(): LiveServer[];
  /** Tells the PR list that the owner's comment or fix was handled. @req FR:reactor/sweep-driver/live.ack */
  acked(key: string, text: string): void;
}

export function createLive(d: LiveDeps): Live {
  const state = new Map<string, LiveServer>();
  const procs = new Map<string, { proc: ServerProc; cleanup(): Promise<void>; cancel?: () => void }>();
  const names = () => d.values()['queue.names'];
  let ticking: Promise<void> | undefined;
  const acks = new Map<string, { at: string; text: string }>();
  /** The PRs that sit in Pending with a server; an earlier ack goes when a PR enters it. */
  const held = new Set<string>();
  // The board reads the reports, so a change tells the host once, and a pass that changes nothing tells it nothing.
  let shown = '';
  const publish = () => { const s = JSON.stringify([[...state.values()], [...acks]]); if (s !== shown) { shown = s; d.changed?.(); } };

  const release = async (k: string) => {
    const p = procs.get(k);
    if (p && state.get(k)?.state === 'running') d.history?.({ key: state.get(k)!.key, kind: 'check', action: 'live', what: 'Live test server stop', outcome: 'done' });
    procs.delete(k);
    p?.cancel?.();
    await p?.proc.kill().catch(() => undefined);
    await p?.cleanup().catch(() => undefined);
  };
  const fail = async (k: string, note: string) => { const s = state.get(k); if (s) state.set(k, { ...s, state: 'blocked', note }); d.log('live.blocked', { key: s?.key, note }); if (s) d.history?.({ key: s.key, kind: 'check', action: 'live', what: 'Live test server start', outcome: 'failed', cause: note }); await release(k); publish(); };

  /** Starts the server of one PR; every failure ends as a plain note on the row. */
  const start = async (key: string, head?: string): Promise<void> => {
    const k = lc(key);
    const label = prLabel(key, names());
    const [repo = '', n = ''] = key.split('#');
    let steps = testSteps(await d.body(repo, Number(n)).catch(() => undefined));
    // The body has no plan: the steps come from the issue and the diff, by an AI session; a server never starts with no steps and no reason shown. @req FR:reactor/sweep-driver/live.steps.derive
    if (!steps.length && d.steps) {
      const got = d.steps.get(key);
      if (got?.steps?.length) steps = got.steps;
      else if (got?.none) {
        state.set(k, { key, state: 'blocked', noLiveTest: got.none, note: `No live test needed: ${got.none}` });
        if (!got.accepted) d.noLiveTest?.(key, got.none);
        return;
      } else if (got?.error) { state.set(k, { key, state: 'blocked', note: `Reactor could not write the test steps of ${label}: ${got.error}` }); return; }
      else { d.steps.want(key); state.set(k, { key, state: 'queued', note: `Reactor is writing the test steps of ${label} before it starts the server.` }); return; }
    }
    state.set(k, { key, state: 'starting', startedAt: (d.now?.() ?? new Date()).toISOString(), ...(head ? { head } : {}), ...(steps.length ? { steps } : { noTestPlan: true }) });
    // A live server runs the code of the PR, so only a PR of the owner gets one. @req FR:reactor/sweep-driver/switch.untrusted.install
    if (d.trusted && !(await d.trusted(key).catch(() => false))) { state.set(k, { ...state.get(k)!, state: 'blocked', note: `Reactor does not run the code of ${label}, because it could not confirm that you wrote it. Test this PR yourself.` }); return; }
    const tree = await d.prepare(key).catch(() => undefined);
    if (!tree) { state.set(k, { ...state.get(k)!, state: 'blocked', note: `Reactor could not check out ${label}.` }); return; }
    procs.set(k, { proc: { onOutput: () => undefined, onExit: () => undefined, kill: async () => undefined }, cleanup: tree.cleanup });
    const cmd = runCommand((f) => d.read(tree.dir, f));
    if (!cmd.config && !cmd.script) { await fail(k, `${repoLabel(repo, names())} has no run command, so Reactor cannot start a live test. Test this PR yourself.`); return; }
    const inst = await d.install(tree.dir).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    if (!inst.ok) { await fail(k, `Reactor could not install the dependencies of ${repoLabel(repo, names())}${inst.error ? `: ${inst.error}` : '.'}`); return; }
    const [c, a] = cmd.config ? ['sh', ['-c', cmd.config]] as const : ((r) => [r.cmd, r.args] as const)(d.runScript(tree.dir, cmd.script!));
    const proc = d.spawn(c, [...a], tree.dir);
    const entry = { proc, cleanup: tree.cleanup, cancel: undefined as (() => void) | undefined };
    procs.set(k, entry);
    let seen = '';
    proc.onOutput((text) => {
      const cur = state.get(k);
      if (!cur || cur.state !== 'starting') return;
      // Colour codes and 0.0.0.0 never reach the address, so the pane can open it. @req FR:reactor/sweep-driver/live.address
      seen = (seen + text.replace(ANSI, '')).slice(-2000);
      const m = URL_RE.exec(seen);
      if (m) { entry.cancel?.(); state.set(k, { ...cur, state: 'running', url: m[0].replace(/[.,;]+$/, '').replace('//0.0.0.0', '//localhost') }); d.log('live.running', { key, url: m[0] }); d.history?.({ key, kind: 'check', action: 'live', what: 'Live test server start', outcome: 'done' }); publish(); }
    });
    proc.onExit((code) => {
      const cur = state.get(k);
      if (!cur || !procs.has(k)) return;
      void fail(k, `The server for ${label} stopped${code ? ` with exit code ${code}` : ''}.`);
    });
    entry.cancel = d.after(() => { const cur = state.get(k); if (cur?.state === 'starting') void fail(k, `The server for ${label} started but printed no address in ${Math.round((d.startMs ?? 120_000) / 1000)} s.`); }, d.startMs ?? 120_000);
  };

  return {
    tick() {
      // Two passes never overlap: a second call waits for the first.
      const run = async () => {
        const all = d.board()?.rows ?? [];
        const active = (k: string) => { const s = state.get(k)?.state; return s === 'running' || s === 'starting'; };
        // A PR with an active server keeps it while an action or a saved comment of the owner is on the PR: the PR then sits in Pending. @req FR:reactor/sweep-driver/live.keep
        const rows = all.filter((r) => r.group && (LIVE_GROUPS.has(r.group) || (r.group === 'pending' && r.detail?.pending?.kind !== 'done' && active(lc(`${r.repo}#${r.number}`)))));
        for (const r of rows) { const k = lc(`${r.repo}#${r.number}`); if (r.group === 'pending') { if (!held.has(k)) { held.add(k); acks.delete(k); } } else held.delete(k); }
        const heads = new Map(rows.map((r) => [lc(`${r.repo}#${r.number}`), r.detail?.head] as const));
        // The PRs that have a server come first, so a new start never takes their slot. @req FR:reactor/sweep-driver/live.priority
        rows.sort((a, b) => Number(active(lc(`${b.repo}#${b.number}`))) - Number(active(lc(`${a.repo}#${a.number}`))));
        const want = new Map(rows.map((r) => [lc(`${r.repo}#${r.number}`), `${r.repo}#${r.number}`] as const));
        // A PR that left the group stops its server and drops its state. @req FR:reactor/sweep-driver/live.stop
        for (const k of [...state.keys()]) if (!want.has(k)) { d.steps?.drop(state.get(k)!.key); await release(k); state.delete(k); acks.delete(k); }
        const used = () => [...state.values()].filter((s) => s.state === 'starting' || s.state === 'running').length;
        for (const [k, key] of want) {
          const cur = state.get(k);
          const head = heads.get(k);
          // The PR moved to a new commit: the server rebuilds on it and keeps its slot. @req FR:reactor/sweep-driver/live.restart
          if (cur && (cur.state === 'running' || cur.state === 'starting') && head && cur.head && head !== cur.head) {
            await release(k);
            state.delete(k);
            acks.set(k, { at: (d.now?.() ?? new Date()).toISOString(), text: `Your fix is in: The PR moved to ${head.slice(0, 7)}, and the server restarted on it.` });
            await start(key, head);
            continue;
          }
          if (cur && cur.state !== 'queued') continue;
          if (used() >= d.limit()) { state.set(k, { key, state: 'queued', note: `Waiting for a free server. ${d.limit()} at a time.` }); continue; }
          await start(key, head);
        }
      };
      ticking = (ticking ?? Promise.resolve()).then(run, run).then(publish).finally(() => { ticking = undefined; });
      return ticking;
    },
    async stop() { for (const k of [...procs.keys()]) await release(k); state.clear(); },
    servers: () => [...state.values()],
    acked(key, text) { if (state.has(lc(key)) && !acks.has(lc(key))) { acks.set(lc(key), { at: (d.now?.() ?? new Date()).toISOString(), text }); publish(); } },
    reports() {
      const out = new Map<string, PrReport>();
      for (const s of state.values()) {
        const [repo = '', n = ''] = s.key.split('#');
        out.set(`https://github.com/${lc(repo)}/pull/${n}`, { owner: 'me', pinned: true, serverState: s.state, ...(s.url ? { server: s.url } : {}), ...(s.startedAt ? { serverStartedAt: s.startedAt } : {}), ...(acks.get(lc(s.key)) ? { ack: acks.get(lc(s.key))! } : {}), ...(s.note ? { serverNote: s.note } : {}), ...(s.steps ? { steps: s.steps } : {}), ...(s.noTestPlan ? { noTestPlan: true } : {}) });
      }
      return out;
    },
  };
}

/** The live servers of this host, so the board read sees their reports. */
export const liveHandle: { current?: Live } = {};
