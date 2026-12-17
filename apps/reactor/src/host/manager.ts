/**
 * The Sweep Manager: whether one runs, where it works, and the one place that starts it.
 * Reactor starts it when the owner asks in Settings.
 */
import { spawn as nodeSpawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { writeAtomic } from './actions';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { ActionError } from './actions';
import { installHook } from './driver/guard';
import { readLists, runEnv } from './driver/safety';
import { MANAGER_TEMPLATE } from './managerTemplate';
import { reactorPath } from './userdir';
import { spawnTool } from './proc';

export const MANAGER_KEYS = { folder: 'queue.agent.manager.repo', session: 'queue.agent.manager.session', workers: 'queue.agent.maxWorkers' } as const;
export const DEFAULT_WORKERS = 3;
/** The most the governor takes. */
export const MAX_WORKERS = 16;
const RUNNING_MS = 2 * 60_000;
const IDLE_MS = 24 * 3_600_000;
const CACHE_MS = 30_000;
/** The name of the agent the manager runs as. */
const AGENT = 'pr-sweep-manager';

export type ManagerStatus = 'running' | 'idle' | 'not-found';
export interface ManagerView {
  status: ManagerStatus;
  /** The session that answers as the manager. */
  session?: string;
  /** The name of that session. */
  sessionName?: string;
  /** The session the owner pinned. */
  pinned?: string;
  /** The working folder in use: the setting, else the default. */
  folder: string;
  defaultFolder: string;
  maxWorkers: number;
}
export interface ManagerApi {
  get(): Promise<ManagerView>;
  /** Starts the manager. The page asks the owner first. */
  start(): Promise<ManagerView>;
  /** Opens the folder in the file manager, and makes it first when it is missing. */
  reveal(): void;
}

/** A Claude Code session: its id, its name, and when it last changed. */
export interface SessionInfo { id: string; name: string; updatedAt: number }

/**
 * The seam to the process that runs an agent. It is the only code that starts one, and a test replaces it.
 * @req FR:reactor/app/host.manager.start
 */
export interface AgentRunner { start(o: { cwd: string; sessionId: string }): Promise<void> }

/** What the manager may not do: the clean environment, the deny list, and the guard hook of a run. @req FR:reactor/sweep-driver/switch.never.manager */
export interface ManagerGuard { env: () => NodeJS.ProcessEnv; deny: () => string[]; settings: () => string }

/** The guard of a run, for the manager: the hook file under `~/.xe/reactor/hooks`. @req FR:reactor/sweep-driver/switch.never.manager */
export const runGuard = (values: () => Record<string, string>, env: NodeJS.ProcessEnv = process.env): ManagerGuard => ({ env: () => runEnv(env), deny: () => readLists(values()).deny, settings: () => installHook(reactorPath('hooks', 'guard.cjs')) });

/**
 * Runs `claude --agent pr-sweep-manager` in the working folder, with the new session id, and lets it live on its own.
 * With a guard it gets no token, the deny list, and the hook.
 * @req FR:reactor/sweep-driver/switch.never.manager
 */
export function claudeRunner(spawnFn: typeof nodeSpawn = spawnTool as typeof nodeSpawn, guard?: ManagerGuard): AgentRunner {
  return {
    start: ({ cwd, sessionId }) => new Promise((ok, no) => {
      let lists: string[] = [];
      try { if (guard) { const deny = guard.deny(); lists = [...(deny.length ? ['--disallowedTools', deny.join(',')] : []), '--settings', guard.settings()]; } } catch (e) { no(new ActionError(500, `The manager did not start: the guard hook could not be written. ${e instanceof Error ? e.message : String(e)}`)); return; }
      const child = spawnFn('claude', ['--agent', AGENT, '--session-id', sessionId, '--name', 'Sweep Manager', ...lists], { cwd, detached: true, stdio: 'ignore', ...(guard ? { env: guard.env() } : {}) });
      child.once('error', (e: NodeJS.ErrnoException) => no(new ActionError(e.code === 'ENOENT' ? 424 : 502, e.code === 'ENOENT' ? 'Claude Code is not installed: the `claude` command was not found.' : `The manager did not start: ${e.message}`)));
      child.once('spawn', () => { child.unref(); ok(); });
    }),
  };
}

/** The last bytes of a file, as text. */
function tail(file: string, bytes: number): string {
  const fd = openSync(file, 'r');
  try { const size = statSync(file).size; const len = Math.min(size, bytes); const buf = Buffer.alloc(len); readSync(fd, buf, 0, len, size - len); return buf.toString('utf8'); } finally { closeSync(fd); }
}

/** The sessions Claude Code kept in the last day, read from its own transcript folder: `CLAUDE_CONFIG_DIR`, else `.claude` in the home folder. */
export function readSessions({ env = process.env, home = homedir(), now = Date.now }: { env?: NodeJS.ProcessEnv; home?: string; now?: () => number } = {}): SessionInfo[] {
  const root = join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects');
  const out: SessionInfo[] = [];
  try {
    for (const d of readdirSync(root)) {
      let files: string[] = [];
      try { files = readdirSync(join(root, d)).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
      for (const f of files) {
        try {
          const file = join(root, d, f);
          const at = statSync(file).mtimeMs;
          if (now() - at > IDLE_MS) continue;
          const names = [...tail(file, 256 * 1024).matchAll(/"type":"(?:agent-name|custom-title)","(?:agentName|customTitle)":"((?:[^"\\]|\\.)*)"/g)];
          const name = names.at(-1)?.[1];
          if (name) out.push({ id: basename(f, '.jsonl'), name, updatedAt: at });
        } catch { /* a file that cannot be read is not a session */ }
      }
    }
  } catch { /* no transcript folder: no sessions */ }
  return out;
}

/** The started session id in `~/.xe/reactor/manager.json`. @req FR:reactor/app/host.manager.start */
export function managerState(file: string = reactorPath('manager.json')): { get(): string | undefined; set(id: string): void } {
  return {
    get() { try { const s = (JSON.parse(readFileSync(file, 'utf8')) as { session?: unknown }).session; return typeof s === 'string' && s ? s : undefined; } catch { return undefined; } },
    set(id) { writeAtomic(file, { session: id }); },
  };
}

const isManager = (s: SessionInfo) => /sweep[- ]manager/i.test(s.name);
const folderCmd = (folder: string, platform: NodeJS.Platform = process.platform): [string, string[]] => (platform === 'win32' ? ['explorer.exe', [folder]] : [platform === 'darwin' ? 'open' : 'xdg-open', [folder]]);

/**
 * @req FR:reactor/app/host.manager
 * @req FR:reactor/app/host.manager.discover
 * @req FR:reactor/app/host.manager.folder
 * @req FR:reactor/app/host.manager.start
 * @req FR:reactor/app/host.manager.template
 * @req FR:reactor/app/host.manager.workers
 */
export function createManager({ values, state = managerState(), sessions = () => readSessions(), runner = claudeRunner(), now = Date.now, id = randomUUID, defaultFolder = reactorPath('sweep-manager'), open = (f: string) => { const [c, a] = folderCmd(f); execFile(c, a, () => undefined); }, log = () => undefined }: {
  /** The saved settings. */
  values: () => Record<string, string>;
  /** Where the started session id lives: state, not a setting. @req FR:reactor/app/host.manager.start */
  state?: { get(): string | undefined; set(id: string): void };
  sessions?: () => SessionInfo[];
  runner?: AgentRunner;
  now?: () => number;
  id?: () => string;
  defaultFolder?: string;
  open?: (folder: string) => void;
  log?: (event: string, fields: Record<string, unknown>) => void;
}): ManagerApi {
  let cached: { at: number; list: SessionInfo[] } | undefined;
  let started: { id: string; at: number } | undefined;
  const list = (fresh = false): SessionInfo[] => {
    if (!fresh && cached && now() - cached.at < CACHE_MS) return cached.list;
    cached = { at: now(), list: sessions() };
    return cached.list;
  };
  const folderOf = (v: Record<string, string>) => v[MANAGER_KEYS.folder]?.trim() || defaultFolder;
  const view = (fresh = false): ManagerView => {
    const v = values();
    const pinned = v[MANAGER_KEYS.session]?.trim() || started?.id || state.get() || undefined;
    const all = list(fresh);
    // A pinned session wins; else the newest session named for the manager.
    const hit = pinned ? all.find((s) => s.id === pinned) : all.filter(isManager).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const age = hit ? now() - hit.updatedAt : Infinity;
    // A session just started has no transcript yet, so it counts as running for a short while.
    const fresh0 = !hit && !!pinned && started?.id === pinned && now() - started.at < RUNNING_MS;
    const status: ManagerStatus = fresh0 ? 'running' : !hit || age > IDLE_MS ? 'not-found' : age <= RUNNING_MS ? 'running' : 'idle';
    const n = Number(v[MANAGER_KEYS.workers]);
    return { status, ...(hit && status !== 'not-found' ? { session: hit.id, sessionName: hit.name } : fresh0 ? { session: pinned, sessionName: 'Sweep Manager' } : {}), ...(pinned ? { pinned } : {}), folder: folderOf(v), defaultFolder, maxWorkers: Number.isInteger(n) && n >= 1 && n <= MAX_WORKERS ? n : DEFAULT_WORKERS };
  };
  return {
    get: async () => view(),
    async start() {
      if (view(true).status !== 'not-found') throw new ActionError(409, 'A sweep manager is already running. Reactor starts none beside it.');
      const folder = folderOf(values());
      try {
        // The folder and the agent definition are made on the first start, and a file already there stays. @req FR:reactor/app/host.manager.template
        mkdirSync(join(folder, '.claude', 'agents'), { recursive: true });
        for (const [name, text] of Object.entries(MANAGER_TEMPLATE)) { const f = join(folder, '.claude', 'agents', name); if (!existsSync(f)) writeFileSync(f, text); }
      } catch (e) { throw new ActionError(500, `Reactor could not prepare ${folder}: ${e instanceof Error ? e.message : String(e)}`); }
      const sessionId = id();
      await runner.start({ cwd: folder, sessionId });
      state.set(sessionId);
      cached = undefined;
      started = { id: sessionId, at: now() };
      log('manager-start', { folder, session: sessionId });
      return view(true);
    },
    reveal() {
      const f = folderOf(values());
      try { mkdirSync(f, { recursive: true }); } catch (e) { throw new ActionError(500, `Reactor could not make ${f}: ${e instanceof Error ? e.message : String(e)}`); }
      open(f);
    },
  };
}
