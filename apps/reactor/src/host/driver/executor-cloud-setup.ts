/**
 * The cloud setup of a repo: copy the repo, let the owner trust the folder in a terminal, and check cloud.
 * Claude Code asks for the trust in its own dialog. Reactor shows that dialog to the owner and never answers it.
 */
import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { CloudExecutor } from './executor-cloud';
import type { RepoCheck } from './executor-cloud-store';
import { runEnv } from './safety';

/** One pseudo terminal. */
export interface Pty {
  onData(fn: (data: string) => void): void;
  onExit(fn: () => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}
/** Starts a command under a pseudo terminal. */
export type SpawnPty = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; cols: number; rows: number }) => Pty;

/** Why a setup step failed, as the dialog words it. @req FR:reactor/sweep-driver/cloud.setup.cause */
export type SetupCause = 'no-network' | 'no-access' | 'folder-exists' | 'disk' | 'declined' | 'no-answer' | 'no-claude' | 'timeout' | 'signed-out' | 'no-pr' | 'usage';

/**
 * The cause of a failed setup, from the reason the host has. Undefined when none fits, so the dialog shows the reason as is.
 * @req FR:reactor/sweep-driver/cloud.setup.cause
 */
export function setupCause(reason: string | undefined): SetupCause | undefined {
  const r = reason ?? '';
  if (/usage limit/i.test(r)) return 'usage';
  if (/disk is full|no space left/i.test(r)) return 'disk';
  if (/already exists|not an empty|blocked the install/i.test(r)) return 'folder-exists';
  if (/could not reach|cannot reach the network|ENOTFOUND|network/i.test(r)) return 'no-network';
  if (/did not find the repo|denied your account|denied access|permission/i.test(r)) return 'no-access';
  if (/closed before the folder was trusted/i.test(r)) return 'declined';
  if (/Claude Code is not installed/i.test(r)) return 'no-claude';
  if (/sign in to|not signed in/i.test(r)) return 'signed-out';
  if (/open a PR in this repo|no open PR/i.test(r)) return 'no-pr';
  if (/showed no link in|No result in|timed out|did not finish/i.test(r)) return 'timeout';
  if (/did not start|gave no answer|no answer/i.test(r)) return 'no-answer';
  return undefined;
}

export type SetupStep = 'copy' | 'trust' | 'check' | 'done' | 'fail';
/** The state of the setup of one repo. */
export interface SetupState {
  repo: string;
  step: SetupStep;
  /** `panel`: the terminal shows in the dialog. `app`: the terminal app of the OS opened. `none`: the owner runs the command. */
  terminal?: 'panel' | 'app' | 'none';
  /** The folder of the base clone. */
  dir?: string;
  reason?: string;
  /** The typed cause of a failure. @req FR:reactor/sweep-driver/cloud.setup.cause */
  cause?: SetupCause;
  check?: RepoCheck;
}
export type SetupEvent = { type: 'out'; data: string } | { type: 'state'; state: SetupState };

/**
 * Loads `node-pty`, and makes its `spawn-helper` executable, because some package managers drop the mode.
 * Undefined when it cannot load.
 * @req FR:reactor/sweep-driver/cloud.setup.terminal
 * @req FR:reactor/sweep-driver/cloud.setup.pack
 */
export function loadPty(req: NodeJS.Require = createRequire(typeof __filename === 'string' ? __filename : join(process.cwd(), 'index.js'))): SpawnPty | undefined {
  let pty: { spawn: (file: string, args: string[], o: Record<string, unknown>) => Pty & { onData: (fn: (d: string) => void) => unknown; onExit: (fn: () => void) => unknown } };
  try { pty = req('node-pty') as typeof pty; } catch { return undefined; }
  try {
    const root = dirname(req.resolve('node-pty/package.json')).replace('app.asar', 'app.asar.unpacked');
    const helper = join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
    if (existsSync(helper) && !(statSync(helper).mode & 0o111)) chmodSync(helper, 0o755);
  } catch { /* the spawn says why when the helper cannot run */ }
  return (cmd, args, o) => {
    const p = pty.spawn(cmd, args, { name: 'xterm-256color', cwd: o.cwd, env: o.env, cols: o.cols, rows: o.rows });
    return { onData: (fn) => { p.onData(fn); }, onExit: (fn) => { p.onExit(fn); }, write: (d) => p.write(d), resize: (c, r) => p.resize(c, r), kill: () => p.kill() };
  };
}

/**
 * The command that opens the terminal app of the OS in a folder and runs `claude` there. Undefined where Reactor knows none.
 * @req FR:reactor/sweep-driver/cloud.setup.fallback
 */
export function terminalApp(platform: NodeJS.Platform, dir: string): { cmd: string; args: string[] } | undefined {
  if (platform === 'darwin') return { cmd: 'osascript', args: ['-e', `tell application "Terminal" to do script "cd ${dir.replace(/(["\\$`])/g, '\\$1')} && claude"`, '-e', 'tell application "Terminal" to activate'] };
  if (platform === 'win32') return { cmd: 'cmd.exe', args: ['/c', 'start', '"Reactor"', '/D', dir, 'cmd.exe', '/k', 'claude'] };
  return undefined;
}

export interface CloudSetupDeps {
  cloud: Pick<CloudExecutor, 'ensureBase' | 'trustedBase' | 'validate' | 'state'>;
  /** The pseudo terminal, or undefined when it cannot load. */
  pty?: SpawnPty;
  /** Opens the terminal app of the OS; answers false when it cannot. */
  openApp?: (dir: string) => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  /** Calls `fn` every `ms`; answers the stop. */
  every?: (fn: () => void, ms: number) => () => void;
}

export interface CloudSetup {
  start(repo: string): Promise<SetupState>;
  state(repo: string): SetupState | undefined;
  input(repo: string, data: string): boolean;
  resize(repo: string, cols: number, rows: number): boolean;
  stop(repo: string): void;
  subscribe(repo: string, fn: (e: SetupEvent) => void): () => void;
}

const realEvery = (fn: () => void, ms: number) => { const t = setInterval(fn, ms); return () => clearInterval(t); };

/**
 * @req FR:reactor/sweep-driver/cloud.setup
 * @req FR:reactor/sweep-driver/cloud.setup.terminal
 * @req FR:reactor/sweep-driver/cloud.setup.detect
 * @req FR:reactor/sweep-driver/cloud.setup.skip
 * @req FR:reactor/sweep-driver/cloud.setup.fallback
 * @req FR:reactor/sweep-driver/cloud.base.trust
 */
export function createCloudSetup({ cloud, pty, openApp, env = process.env, every = realEvery }: CloudSetupDeps): CloudSetup {
  interface Live { state: SetupState; started: boolean; term?: Pty; stops: (() => void)[]; subs: Set<(e: SetupEvent) => void>; out: string }
  const lives = new Map<string, Live>();
  const k = (repo: string) => repo.toLowerCase();
  const emit = (l: Live, e: SetupEvent) => { for (const fn of l.subs) fn(e); };
  const set = (l: Live, s: Partial<SetupState>) => {
    // A failure carries its cause; a new step clears it.
    const cause = s.step === 'fail' ? setupCause(s.reason) : undefined;
    const { cause: _old, ...rest } = l.state;
    l.state = { ...rest, ...s, ...(cause ? { cause } : {}) }; emit(l, { type: 'state', state: l.state }); };
  const end = (l: Live) => { for (const s of l.stops.splice(0)) s(); try { l.term?.kill(); } catch { /* it ended */ } l.term = undefined; };

  /** Starts the cloud check, and follows it until it passes or fails. */
  const check = async (l: Live) => {
    end(l);
    set(l, { step: 'check' });
    const c = await cloud.validate(l.state.repo);
    const done = (r: RepoCheck) => { end(l); set(l, r.state === 'pass' ? { step: 'done', check: r } : { step: 'fail', check: r, reason: r.reason ?? 'The cloud check failed.' }); };
    if (c.state !== 'checking') { done(c); return; }
    set(l, { check: c });
    l.stops.push(every(() => {
      const r = cloud.state().repos[k(l.state.repo)];
      if (r && r.state !== 'checking') done(r); else if (r) set(l, { check: r });
    }, 2_000));
  };

  return {
    async start(repo) {
      const prev = lives.get(k(repo));
      // One setup per repo at a time.
      if (prev?.started && (prev.state.step === 'copy' || prev.state.step === 'trust' || prev.state.step === 'check')) return prev.state;
      if (prev) end(prev);
      const l: Live = { state: { repo, step: 'copy' }, started: true, stops: [], subs: prev?.subs ?? new Set(), out: '' };
      lives.set(k(repo), l);
      set(l, { step: 'copy' });
      const b = await cloud.ensureBase(repo);
      if ('error' in b) { set(l, { step: 'fail', reason: b.error }); return l.state; }
      set(l, { dir: b.dir });
      // @req FR:reactor/sweep-driver/cloud.setup.skip
      if (cloud.trustedBase(repo)) { void check(l); return l.state; }
      set(l, { step: 'trust' });
      // The owner answers the trust question; Reactor only reads the flag. @req FR:reactor/sweep-driver/cloud.setup.detect
      l.stops.push(every(() => { if (l.state.step === 'trust' && cloud.trustedBase(repo)) void check(l); }, 1_000));
      if (pty) {
        try {
          const term = pty('claude', [], { cwd: b.dir, env: runEnv(env), cols: 100, rows: 30 });
          l.term = term;
          term.onData((d) => { l.out = (l.out + d).slice(-50_000); emit(l, { type: 'out', data: d }); });
          // A terminal that ends with no trust leaves the step open for Try again.
          term.onExit(() => { if (l.term === term) { l.term = undefined; if (l.state.step === 'trust' && !cloud.trustedBase(repo)) set(l, { step: 'fail', reason: 'Claude Code closed before the folder was trusted.' }); } });
          set(l, { terminal: 'panel' });
          return l.state;
        } catch { /* falls back to the terminal app */ }
      }
      // @req FR:reactor/sweep-driver/cloud.setup.fallback
      set(l, { terminal: openApp && await openApp(b.dir).catch(() => false) ? 'app' : 'none' });
      return l.state;
    },
    state: (repo) => lives.get(k(repo))?.state,
    input(repo, data) { const t = lives.get(k(repo))?.term; if (!t) return false; t.write(data); return true; },
    resize(repo, cols, rows) { const t = lives.get(k(repo))?.term; if (!t) return false; try { t.resize(Math.max(20, Math.min(400, cols)), Math.max(5, Math.min(200, rows))); } catch { /* it ended */ } return true; },
    stop(repo) { const l = lives.get(k(repo)); if (!l) return; end(l); if (l.state.step !== 'done') set(l, { step: 'fail', reason: 'Setup stopped.' }); },
    subscribe(repo, fn) {
      let l = lives.get(k(repo));
      if (!l) { l = { state: { repo, step: 'copy' }, started: false, stops: [], subs: new Set(), out: '' }; lives.set(k(repo), l); }
      const live = l;
      live.subs.add(fn);
      // A new viewer gets the screen so far and the step.
      if (live.out) fn({ type: 'out', data: live.out });
      fn({ type: 'state', state: live.state });
      return () => { live.subs.delete(fn); };
    },
  };
}
