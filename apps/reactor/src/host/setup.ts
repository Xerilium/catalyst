/**
 * First-run setup: find what is missing, install a tool from its official channel on one click, and start each sign-in in a terminal.
 * Reactor never reads a sign-in. It reads only the status command of each tool.
 */
import { FAILED } from '../failed';
import { BodyError, readJsonObject } from './http';
import { existsSync, readFileSync } from 'node:fs';
import { writeTextAtomic, readJsonFile } from './atomic';
import { dirname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { delimiter } from 'node:path';
import { knownDirs, mergePath, shellPath } from './path';
import { execTool, resolveCommand } from './proc';
import type { Pty, SpawnPty } from './driver/executor-cloud-setup';
import type { DriverRoutes } from './driver/routes';
import { runEnv } from './driver/safety';
import { reactorPath } from './userdir';
import { sendJson } from './http';
import { SETUP_PROBE_MS, TOOL_PROBE_MS } from './limits';
import { sseFrame } from './http';

export type ItemId = 'git' | 'gh' | 'node' | 'claude' | 'github-auth' | 'claude-auth' | 'catalyst';
/** The order of the rows. @req FR:reactor/setup/walk.dialog.order */
export const ITEM_IDS: ItemId[] = ['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth', 'catalyst'];
export type ItemState = 'ready' | 'missing' | 'needs-signin' | 'checking' | 'skipped' | 'blocked';
export type Purpose = 'board' | 'ai' | 'catalyst';

export interface InstallInfo {
  command: string;
  source: string;
  channel: 'xcode' | 'brew' | 'winget' | 'npm' | 'vendor';
  /** The vendor page, the second choice. */
  page?: string;
  /** Set while the channel itself is missing; the page offers `page` and not the command. */
  channelMissing?: 'brew' | 'winget';
}
export interface SetupItem {
  id: ItemId;
  state: ItemState;
  /** The state the check found, whatever the skip says. @req FR:reactor/setup/skip.undo */
  actual: Exclude<ItemState, 'skipped'>;
  version?: string;
  /** Installed, but not on the PATH Reactor read: it needs a restart to see it. */
  restart?: boolean;
  needs: ItemId[];
  purpose: Purpose;
  install?: InstallInfo;
  reason: string;
  /** The row that holds this one, or `offline`. */
  hold?: ItemId | 'offline';
  repos?: string[];
  skipped: boolean;
  /** The source of a ready `github-auth` that is not the `gh` sign-in. @req FR:reactor/setup/signin.token */
  via?: string;
  /** `Sign in expired`. @req FR:reactor/setup/signin.expired */
  expired?: boolean;
  /** The terminal now open for this row. */
  session?: { kind: 'install' | 'signin'; terminal: 'panel' | 'app' | 'none'; command: string; failed?: string };
}
export interface SetupView {
  platform: NodeJS.Platform;
  offline: boolean;
  items: SetupItem[];
  ready: number;
  /** True when every item is ready or skipped. */
  done: boolean;
  step?: ItemId;
  lastPass?: string;
  options: Partial<Record<OptionId, OptionChoice>>;
  /** How many repos the sign-in can read, and why the read failed; left out before GitHub is signed in. @req FR:reactor/setup/repos.count */
  repos?: { found: number; error?: string };
}
/** The optional choices of step 3. @req FR:reactor/setup/wizard.defaults.later */
export const OPTION_IDS = ['collections', 'catalyst', 'autopilot', 'commands', 'cloud'] as const;
export type OptionId = (typeof OPTION_IDS)[number];
export type OptionChoice = 'chosen' | 'skipped';
export interface SetupSaved { skipped: ItemId[]; step?: ItemId; lastPass?: string; options?: Partial<Record<OptionId, OptionChoice>> }

const NEEDS: Record<ItemId, ItemId[]> = {
  git: [], node: [], gh: [], claude: [], 'github-auth': ['gh'], 'claude-auth': ['claude'], catalyst: ['git', 'node', 'gh', 'github-auth'],
};
const PURPOSE: Record<ItemId, Purpose> = { git: 'catalyst', node: 'catalyst', gh: 'board', claude: 'ai', 'github-auth': 'board', 'claude-auth': 'ai', catalyst: 'catalyst' };
const NAME: Record<ItemId, string> = { git: 'Git', node: 'Node', gh: 'GitHub CLI', claude: 'Claude Code', 'github-auth': 'GitHub sign-in', 'claude-auth': 'Claude Code sign-in', catalyst: 'Catalyst' };
const PAGE: Partial<Record<ItemId, string>> = { git: 'https://git-scm.com/downloads', gh: 'https://cli.github.com', node: 'https://nodejs.org', claude: 'https://code.claude.com/docs/en/setup' };

/**
 * The only install commands. Anything else is refused.
 * @req FR:reactor/setup/install.official.table
 */
// @req FR:reactor/setup/platform.windows
// @req FR:reactor/setup/platform.linux
export const INSTALL_TABLE: Record<'darwin' | 'win32', Partial<Record<ItemId, { cmd: string; args: string[]; source: string; channel: InstallInfo['channel'] }>>> = {
  darwin: {
    git: { cmd: 'xcode-select', args: ['--install'], source: 'Apple Xcode Command Line Tools', channel: 'xcode' },
    gh: { cmd: 'brew', args: ['install', 'gh'], source: 'Homebrew', channel: 'brew' },
    node: { cmd: 'brew', args: ['install', 'node'], source: 'Homebrew', channel: 'brew' },
    claude: { cmd: 'brew', args: ['install', '--cask', 'claude-code'], source: 'Homebrew', channel: 'brew' },
  },
  win32: {
    git: { cmd: 'winget', args: ['install', '--id', 'Git.Git', '-e'], source: 'winget', channel: 'winget' },
    gh: { cmd: 'winget', args: ['install', '--id', 'GitHub.cli', '-e'], source: 'winget', channel: 'winget' },
    node: { cmd: 'winget', args: ['install', '--id', 'OpenJS.NodeJS.LTS', '-e'], source: 'winget', channel: 'winget' },
    claude: { cmd: 'winget', args: ['install', '--id', 'Anthropic.ClaudeCode', '-e'], source: 'winget', channel: 'winget' },
  },
};
/** The npm choice for Claude Code. @req FR:reactor/setup/install.official.npm */
export const NPM_CLAUDE = { cmd: 'npm', args: ['install', '-g', '@anthropic-ai/claude-code'], source: 'npm', channel: 'npm' as const };
const SIGNIN: Partial<Record<ItemId, { cmd: string; args: string[] }>> = { 'github-auth': { cmd: 'gh', args: ['auth', 'login', '--web'] }, 'claude-auth': { cmd: 'claude', args: ['auth', 'login'] } };

const line = (c: { cmd: string; args: string[] }) => [c.cmd, ...c.args].join(' ');

/** True when `cmd args` is one command of the install table or the sign-in list. @req FR:reactor/setup/install.official.table */
// @req FR:reactor/setup/install.official.nopipe
export function isOfficial(platform: NodeJS.Platform, cmd: string, args: string[]): boolean {
  const same = (c: { cmd: string; args: string[] }) => c.cmd === cmd && c.args.length === args.length && c.args.every((a, i) => a === args[i]);
  const table = INSTALL_TABLE[platform as 'darwin' | 'win32'];
  return Object.values(table ?? {}).some((c) => !!c && same(c)) || same(NPM_CLAUDE) || Object.values(SIGNIN).some((c) => !!c && same(c));
}

/** The `PATH` values of the machine and the user, from `reg query` text. @req FR:reactor/setup/platform.windows.path */
export function parseRegPath(out: string, env: NodeJS.ProcessEnv): string[] {
  const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(out);
  if (!m) return [];
  const expand = (s: string) => s.replace(/%([^%]+)%/g, (all, k: string) => env[k] ?? env[k.toUpperCase()] ?? all);
  return expand(m[1]!.trim()).split(';').map((s) => s.trim()).filter(Boolean);
}

const REG_KEYS = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'];

/**
 * Reads the `PATH` again, never from a kept copy. macOS: the login shell, else the usual folders. Windows: the machine and user values of the registry.
 * @req FR:reactor/setup/first.detect.path
 * @req FR:reactor/setup/platform.windows.path
 */
export async function freshPath({ env, platform, home = homedir(), shell = env.SHELL || '/bin/zsh', read = shellPath, reg = (key) => execTool('reg', ['query', key, '/v', 'Path'], { timeout: TOOL_PROBE_MS }).then((r) => r.out) }: {
  env: NodeJS.ProcessEnv; platform: NodeJS.Platform; home?: string; shell?: string;
  read?: (shell: string) => Promise<string | undefined>; reg?: (key: string) => Promise<string>;
}): Promise<string> {
  const key = platform === 'win32' ? (Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path') : 'PATH';
  const sep = platform === 'win32' ? ';' : delimiter;
  const now = (env[key] ?? '').split(sep).filter(Boolean);
  if (platform === 'win32') {
    const regs = await Promise.all(REG_KEYS.map((k) => reg(k).then((o) => parseRegPath(o, env), () => [] as string[])));
    return mergePath([...regs.flat(), ...now], []).join(sep);
  }
  const got = await read(shell);
  return mergePath(got ? got.split(delimiter) : now, got ? now : knownDirs(home)).join(delimiter);
}

type Run = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; out: string }>;
const realRun: Run = (cmd, args, env) => execTool(cmd, args, { env, timeout: SETUP_PROBE_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));

const realReach = async (url: string): Promise<boolean> => {
  try { await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3000) }); return true; } catch { return false; }
};

const realEvery = (fn: () => void, ms: number) => { const t = setInterval(fn, ms); return () => clearInterval(t); };

/** The command that opens the terminal app of the OS with one command line. */
export function terminalLine(platform: NodeJS.Platform, text: string): { cmd: string; args: string[] } | undefined {
  if (platform === 'darwin') return { cmd: 'osascript', args: ['-e', `tell application "Terminal" to do script "${text.replace(/(["\\])/g, '\\$1')}"`, '-e', 'tell application "Terminal" to activate'] };
  if (platform === 'win32') return { cmd: 'cmd.exe', args: ['/c', 'start', '"Reactor"', 'cmd.exe', '/k', text] };
  return undefined;
}

export interface SetupDeps {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Runs a status or version command. A test replaces it, so no tool starts. */
  run?: Run;
  /** The preflight of the switch. @req FR:reactor/setup/first.detect.reuse */
  preflight: () => Promise<{ checks: { id: string; ok: boolean; reason: string; signIn?: 'expired' | 'none' }[]; version?: string }>;
  /** The pseudo terminal, or undefined when it cannot load. */
  pty?: SpawnPty;
  /** Opens the terminal app of the OS with a command line; answers false when it cannot. */
  openApp?: (text: string) => Promise<boolean>;
  /** Reads `PATH` again. */
  path?: () => Promise<string>;
  /** Tells whether a file exists; a test replaces it. */
  exists?: (file: string) => boolean;
  /** Relaunches the app so it reads the new PATH. @req FR:reactor/setup/install.verify.path */
  restart?: () => void;
  /** Whether a URL answers. */
  reach?: (url: string) => Promise<boolean>;
  /** The repos that lack Catalyst; undefined when unknown. */
  catalystRepos?: () => Promise<string[] | undefined>;
  /** The count of repos the sign-in can read; it throws with the cause when the read fails. @req FR:reactor/setup/repos.count */
  repos?: () => Promise<{ found: number }>;
  /** Adds owner and repo names to the repos Reactor follows. @req FR:reactor/setup/repos.save */
  saveRepos?: (names: string[]) => Promise<void>;
  file?: string;
  every?: (fn: () => void, ms: number) => () => void;
  now?: () => Date;
}

export interface SetupApi {
  get(): Promise<SetupView>;
  recheck(): Promise<SetupView>;
  skip(id: unknown): Promise<SetupView>;
  unskip(id: unknown): Promise<SetupView>;
  step(id: unknown): void;
  option(id: unknown, choice: unknown): Promise<SetupView>;
  install(id: unknown, via?: unknown): Promise<SetupView>;
  signin(id: unknown): Promise<SetupView>;
  /** Saves owner and repo names to the repos Reactor follows. @req FR:reactor/setup/repos.save */
  saveRepos(names: unknown): Promise<SetupView>;
  input(id: string, data: string): boolean;
  resize(id: string, cols: number, rows: number): boolean;
  stop(id: string): void;
  /** Relaunches the app; false when the host cannot. */
  restart(): boolean;
  subscribe(id: string, fn: (e: { type: 'out'; data: string } | { type: 'state'; item?: SetupItem }) => void): () => void;
}

/** An owner, or an owner and a repo. */
const REPO_NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/;

/** Why the read of repos failed, in plain words: a sign-in problem says so, else the message without a stack. */
function reposCause(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/credential|401|403|unauthori[sz]ed|sign-in|token/i.test(m)) return 'GitHub did not accept the sign-in. Sign in again, then check again.';
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network|offline/i.test(m)) return 'Reactor could not reach GitHub.';
  return `GitHub did not answer the read of your repos${m ? `: ${m.replace(/^\w*Error:\s*/, '').slice(0, 120)}` : ''}.`;
}

/** A refusal with a status. */
export class SetupError extends Error { constructor(readonly status: number, message: string) { super(message); } }

const asId = (id: unknown): ItemId => { if (typeof id !== 'string' || !ITEM_IDS.includes(id as ItemId)) throw new SetupError(400, 'That setup item is not known.'); return id as ItemId; };

/**
 * @req FR:reactor/setup/first.detect
 * @req FR:reactor/setup/first.detect.items
 * @req FR:reactor/setup/first.resume
 * @req FR:reactor/setup/first.resume.live
 * @req FR:reactor/setup/first.private
 * @req FR:reactor/setup/install.official
 * @req FR:reactor/setup/install.confirm
 * @req FR:reactor/setup/install.terminal
 * @req FR:reactor/setup/install.verify
 * @req FR:reactor/setup/signin.start
 * @req FR:reactor/setup/signin.detect
 * @req FR:reactor/setup/signin.cancel
 * @req FR:reactor/setup/skip.action
 * @req FR:reactor/setup/offline.detect
 * @req NFR:reactor/setup/safe
 */
export function createSetup(deps: SetupDeps): SetupApi {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const run = deps.run ?? realRun;
  const reach = deps.reach ?? realReach;
  const every = deps.every ?? realEvery;
  const now = deps.now ?? (() => new Date());
  const file = deps.file ?? reactorPath('setup.json');
  const pathKey = () => (platform === 'win32' ? (Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path') : 'PATH');
  const readPath = deps.path ?? (() => freshPath({ env, platform }));

  const load = (): SetupSaved => {
    try {
      const j = readJsonFile(file) as Partial<SetupSaved>;
      return { skipped: (j.skipped ?? []).filter((s): s is ItemId => ITEM_IDS.includes(s as ItemId)), ...(j.step && ITEM_IDS.includes(j.step) ? { step: j.step } : {}), ...(typeof j.lastPass === 'string' ? { lastPass: j.lastPass } : {}), ...(j.options && typeof j.options === 'object' ? { options: Object.fromEntries(Object.entries(j.options).filter(([k, v]) => (OPTION_IDS as readonly string[]).includes(k) && (v === 'chosen' || v === 'skipped'))) } : {}) };
    } catch { return { skipped: [] }; }
  };
  const save = (s: SetupSaved) => { writeTextAtomic(file, `${JSON.stringify(s)}\n`); };

  /** The items whose install ended and whose tool sits in a known folder that PATH lacks: Reactor must restart to see it. */
  const restartIds = new Set<ItemId>();
  interface Live { kind: 'install' | 'signin'; command: string; terminal: 'panel' | 'app' | 'none'; term?: Pty; stop?: () => void; out: string; failed?: string; ended?: boolean }
  const lives = new Map<ItemId, Live>();
  const subs = new Map<ItemId, Set<(e: { type: 'out'; data: string } | { type: 'state'; item?: SetupItem }) => void>>();
  let last: SetupView | undefined;
  const emit = (id: ItemId, e: { type: 'out'; data: string } | { type: 'state'; item?: SetupItem }) => { for (const fn of subs.get(id) ?? []) fn(e); };
  const push = (id: ItemId) => emit(id, { type: 'state', item: last?.items.find((i) => i.id === id) });

  /** Looks for one tool by its own version command. */
  const probe = async (cmd: string, e: NodeJS.ProcessEnv, args: string[] = ['--version']) => {
    const r = await run(cmd, args, e).catch(() => undefined);
    return r?.code === 0 ? r.out.trim().split('\n')[0]?.trim().slice(0, 80) || 'found' : undefined;
  };

  type Raw = { state: 'ready' | 'missing' | 'needs-signin'; version?: string; reason: string; via?: string; expired?: boolean };
  const MISSING = (id: ItemId): string => `${NAME[id]} is not installed.`;

  const detect = async (): Promise<Record<ItemId, Raw>> => {
    // PATH is read again on each check, so a tool just installed is found with no restart.
    const p = await readPath().catch(() => env[pathKey()] ?? '');
    env[pathKey()] = p;
    const e: NodeJS.ProcessEnv = { ...env, [pathKey()]: p };
    const tool = async (id: 'git' | 'gh' | 'node'): Promise<Raw> => {
      const v = await probe(id, e);
      if (!v) return { state: 'missing', reason: MISSING(id) };
      if (id === 'node' && !(await probe('npx', e))) return { state: 'missing', reason: 'Node is installed but npx is missing.' };
      return { state: 'ready', version: v, reason: '' };
    };
    const [git, gh, node, pre] = await Promise.all([tool('git'), tool('gh'), tool('node'), deps.preflight().catch(() => undefined)]);
    const out = { git, gh, node } as Record<ItemId, Raw>;
    const c = (id: string) => pre?.checks.find((x) => x.id === id);
    const claudeOk = c('claude')?.ok === true;
    out.claude = claudeOk ? { state: 'ready', ...(pre?.version ? { version: pre.version } : {}), reason: '' } : { state: 'missing', reason: MISSING('claude') };
    const authOk = c('auth')?.ok === true;
    const exp = c('auth')?.signIn === 'expired';
    out['claude-auth'] = authOk ? { state: 'ready', reason: '' } : { state: 'needs-signin', reason: exp ? 'Claude Code sign-in expired.' : 'Claude Code is not signed in.', ...(exp ? { expired: true } : {}) };
    if (env.GITHUB_TOKEN?.trim()) out['github-auth'] = { state: 'ready', via: 'GITHUB_TOKEN', reason: '' };
    else if (gh.state === 'ready') {
      const r = await run('gh', ['auth', 'status'], e).catch(() => ({ code: 1, out: '' }));
      const expired = r.code !== 0 && /expired|invalid/i.test(r.out);
      out['github-auth'] = r.code === 0 ? { state: 'ready', reason: '' } : { state: 'needs-signin', reason: expired ? 'GitHub sign-in expired.' : 'GitHub is not signed in.', ...(expired ? { expired: true } : {}) };
    } else out['github-auth'] = { state: 'needs-signin', reason: 'GitHub is not signed in.' };
    out.catalyst = { state: 'ready', reason: '' };
    return out;
  };

  const build = async (): Promise<SetupView> => {
    const saved = load();
    const raw = await detect();
    // @req FR:reactor/setup/platform.windows.git
    const need = (id: ItemId) => NEEDS[id].concat(platform === 'win32' && id === 'claude' ? ['git'] : []);
    // Catalyst is read only when its tools are ready, so it makes no GitHub call before then.
    let repos: string[] | undefined;
    const catReady = need('catalyst').every((n) => raw[n].state === 'ready');
    if (!catReady) raw.catalyst = { state: 'missing', reason: 'Catalyst is not checked yet.' };
    if (catReady && deps.catalystRepos) {
      repos = await deps.catalystRepos().catch(() => undefined);
      if (repos?.length) raw.catalyst = { state: 'missing', reason: repos.length === 1 ? 'Catalyst is not in 1 repo.' : `Catalyst is not in ${repos.length} repos.` };
    }
    const bad = ITEM_IDS.some((id) => raw[id].state !== 'ready');
    // @req FR:reactor/setup/offline.local
    // @req FR:reactor/setup/first.detect.fast
    const offline = bad && !(await Promise.all(['https://github.com', 'https://registry.npmjs.org'].map(reach))).some(Boolean);
    const brew = platform === 'darwin' ? !!(await probe('brew', { ...env }).catch(() => undefined)) : true;
    // @req FR:reactor/setup/platform.windows.winget
    const winget = platform === 'win32' ? !!(await probe('winget', { ...env }).catch(() => undefined)) : true;
    const items: SetupItem[] = ITEM_IDS.map((id) => {
      const r = raw[id];
      const needs = need(id);
      const skipped = saved.skipped.includes(id);
      const firstBad = needs.find((n) => raw[n].state !== 'ready');
      let state: ItemState = r.state;
      let reason = r.reason;
      let hold: SetupItem['hold'];
      if (r.state !== 'ready') {
        if (skipped) state = 'skipped';
        else if (firstBad) { state = 'blocked'; hold = firstBad; reason = `Finish ${NAME[firstBad]} first.`; }
        else if (offline && (id !== 'catalyst')) { state = 'blocked'; hold = 'offline'; reason = 'Reactor cannot reach the internet. Installs and sign-ins need it.'; }
      }
      const t = platform === 'darwin' || platform === 'win32' ? INSTALL_TABLE[platform][id] : undefined;
      const install: InstallInfo | undefined = r.state === 'missing' && t ? {
        command: line(t), source: t.source, channel: t.channel,
        ...(PAGE[id] ? { page: PAGE[id] } : {}),
        // Homebrew and winget are not installed by Reactor. @req FR:reactor/setup/install.official.nobrew
        ...(t.channel === 'brew' && !brew ? { channelMissing: 'brew' as const, page: 'https://brew.sh' } : {}),
        ...(t.channel === 'winget' && !winget ? { channelMissing: 'winget' as const } : {}),
      } : r.state === 'missing' && PAGE[id] ? { command: '', source: 'vendor', channel: 'vendor', page: PAGE[id] } : undefined;
      const live = lives.get(id);
      return {
        id, state, actual: r.state, needs, purpose: PURPOSE[id], reason, skipped,
        ...(r.version ? { version: r.version } : {}), ...(install ? { install } : {}), ...(hold ? { hold } : {}),
        ...(id === 'catalyst' && repos ? { repos } : {}), ...(r.via ? { via: r.via } : {}), ...(r.expired ? { expired: true } : {}),
        ...(restartIds.has(id) && r.state === 'missing' ? { restart: true } : {}),
        ...(live ? { session: { kind: live.kind, terminal: live.terminal, command: live.command, ...(live.failed ? { failed: live.failed } : {}) } } : {}),
      };
    });
    const ready = items.filter((i) => i.state === 'ready').length;
    const done = items.every((i) => i.state === 'ready' || i.state === 'skipped');
    if (done && !offline) { const s = load(); if (!s.lastPass || s.lastPass < now().toISOString()) save({ ...s, lastPass: now().toISOString() }); }
    const s2 = load();
    // The count is read only once GitHub is signed in. @req FR:reactor/setup/repos.count
    let reposView: SetupView['repos'];
    if (deps.repos && raw['github-auth'].state === 'ready') {
      try { reposView = { found: (await deps.repos()).found }; } catch (e) { reposView = { found: 0, error: reposCause(e) }; }
    }
    last = { platform, offline, items, ready, done, options: s2.options ?? {}, ...(reposView ? { repos: reposView } : {}), ...(s2.step ? { step: s2.step } : {}), ...(s2.lastPass ? { lastPass: s2.lastPass } : {}) };
    return last;
  };

  /** True when the tool of the item sits in a known folder, so it is installed but not on the PATH Reactor read. */
  const foundOffPath = (id: ItemId): boolean => {
    if (platform === 'win32' || !(id === 'git' || id === 'gh' || id === 'node' || id === 'claude')) return false;
    const has = deps.exists ?? existsSync;
    return knownDirs().some((d) => has(`${d}/${id}`));
  };
  const finish = (id: ItemId, l: Live) => { l.stop?.(); l.stop = undefined; try { l.term?.kill(); } catch { /* it ended */ } l.term = undefined; l.ended = true; };

  /** Starts one command in a terminal, and checks the row every 2 seconds until it is ready. */
  const launch = async (id: ItemId, kind: Live['kind'], c: { cmd: string; args: string[] }): Promise<void> => {
    if (!isOfficial(platform, c.cmd, c.args)) throw new SetupError(400, 'Reactor does not run that command.');
    const prev = lives.get(id);
    if (prev && !prev.ended) throw new SetupError(409, 'That is already running.');
    const l: Live = { kind, command: line(c), terminal: 'none', out: '' };
    lives.set(id, l);
    const sweep = async () => {
      const v = await build().catch(() => undefined);
      const item = v?.items.find((i) => i.id === id);
      if (item?.actual === 'ready' && !l.ended) { finish(id, l); lives.delete(id); await build().catch(() => undefined); push(id); }
    };
    l.stop = every(() => { if (!l.ended) void sweep(); }, 2_000);
    const e = runEnv({ ...env, [pathKey()]: env[pathKey()] ?? '' });
    if (deps.pty) {
      try {
        const r = resolveCommand(c.cmd, c.args, { platform, env: e });
        // @req FR:reactor/setup/install.terminal.admin
        // @req FR:reactor/setup/signin.private
        const term = deps.pty(r.file, r.args, { cwd: homedir(), env: e, cols: 100, rows: 24 });
        l.term = term; l.terminal = 'panel';
        term.onData((d) => { l.out = (l.out + d).slice(-50_000); emit(id, { type: 'out', data: d }); });
        term.onExit(() => {
          if (l.term !== term || l.ended) return;
          l.term = undefined;
          void (async () => {
            const v = await build().catch(() => undefined);
            const item = v?.items.find((i) => i.id === id);
            if (item?.actual === 'ready') { finish(id, l); lives.delete(id); await build().catch(() => undefined); }
            else if (kind === 'install' && foundOffPath(id)) { finish(id, l); lives.delete(id); restartIds.add(id); }
            else if (kind === 'install' && platform === 'darwin' && id === 'git') l.failed = 'Finish the installer window, then check again.';
            else { finish(id, l); l.failed = kind === 'install' ? 'The install did not finish. See the terminal for details.' : 'The sign-in did not finish.'; }
            await build().catch(() => undefined);
            push(id);
          })();
        });
        return;
      } catch { /* falls back to the terminal app */ }
    }
    // @req FR:reactor/setup/install.terminal.fallback
    const opened = deps.openApp ? await deps.openApp(line(c)).catch(() => false) : false;
    l.terminal = opened ? 'app' : 'none';
  };

  const api: SetupApi = {
    get: build,
    recheck: build,
    restart: () => { if (!deps.restart) return false; deps.restart(); return true; },
    async skip(id) { const i = asId(id); const s = load(); if (!s.skipped.includes(i)) save({ ...s, skipped: [...s.skipped, i] }); return build(); },
    async unskip(id) { const i = asId(id); const s = load(); save({ ...s, skipped: s.skipped.filter((x) => x !== i) }); return build(); },
    async option(id, choice) {
      if (typeof id !== 'string' || !(OPTION_IDS as readonly string[]).includes(id)) throw new SetupError(400, 'That option is not known.');
      if (choice !== 'chosen' && choice !== 'skipped') throw new SetupError(400, 'That choice is not known.');
      const s = load();
      save({ ...s, options: { ...s.options, [id]: choice } });
      return build();
    },
    step(id) { const i = asId(id); save({ ...load(), step: i }); },
    async install(id, via) {
      const i = asId(id);
      const v = await build();
      const item = v.items.find((x) => x.id === i)!;
      if (item.actual === 'ready') throw new SetupError(409, `${NAME[i]} is already installed.`);
      if (item.hold === 'offline') throw new SetupError(409, 'Reactor cannot reach the internet. Installs and sign-ins need it.');
      if (item.hold) throw new SetupError(409, item.reason);
      let c: { cmd: string; args: string[] } | undefined;
      if (via === 'npm') {
        if (i !== 'claude') throw new SetupError(400, 'npm installs only Claude Code.');
        if (v.items.find((x) => x.id === 'node')?.actual !== 'ready') throw new SetupError(409, 'Finish Node first.');
        c = NPM_CLAUDE;
      } else if (via !== undefined) throw new SetupError(400, 'That install channel is not known.');
      else {
        const t = platform === 'darwin' || platform === 'win32' ? INSTALL_TABLE[platform][i] : undefined;
        if (!t) throw new SetupError(400, 'Reactor has no install for that item.');
        if (item.install?.channelMissing) throw new SetupError(409, item.install.channelMissing === 'brew' ? 'Homebrew is not installed. Open brew.sh to install it.' : 'winget is not installed. It comes with App Installer from Microsoft.');
        c = t;
      }
      api.step(i);
      await launch(i, 'install', c);
      return build();
    },
    async signin(id) {
      const i = asId(id);
      const c = SIGNIN[i];
      if (!c) throw new SetupError(400, 'That item has no sign-in.');
      const v = await build();
      const item = v.items.find((x) => x.id === i)!;
      if (item.actual === 'ready') throw new SetupError(409, 'That is already signed in.');
      if (item.hold === 'offline') throw new SetupError(409, 'Reactor cannot reach the internet. Installs and sign-ins need it.');
      if (item.hold) throw new SetupError(409, item.reason);
      api.step(i);
      await launch(i, 'signin', c);
      return build();
    },
    async saveRepos(names) {
      if (!Array.isArray(names) || names.length === 0 || names.length > 100) throw new SetupError(400, 'Send between 1 and 100 repo names.');
      const seen = new Set<string>();
      const clean: string[] = [];
      for (const n of names) {
        const name = typeof n === 'string' ? n.trim() : '';
        if (!REPO_NAME.test(name) || name.split('/').some((p) => p === '.' || p === '..')) throw new SetupError(400, `${typeof n === 'string' && n.trim() ? n.trim().slice(0, 60) : 'An empty name'} is not an owner or a repo name. Use owner or owner/repo.`);
        if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); clean.push(name); }
      }
      if (!deps.saveRepos) throw new SetupError(501, 'Reactor cannot save repo names here.');
      try { await deps.saveRepos(clean); } catch { throw new SetupError(500, 'Reactor could not save the repo names. Check that its settings file can be written, then try again.'); }
      return build();
    },
    input(id, data) { const l = lives.get(id as ItemId); if (!l?.term) return false; l.term.write(data); return true; },
    resize(id, cols, rows) { const l = lives.get(id as ItemId); if (!l?.term) return false; try { l.term.resize(Math.max(20, Math.min(400, cols)), Math.max(5, Math.min(200, rows))); } catch { /* it ended */ } return true; },
    stop(id) {
      const l = lives.get(id as ItemId);
      if (!l) return;
      finish(id as ItemId, l);
      // Cancel keeps the row open with no error. @req FR:reactor/setup/signin.cancel
      lives.delete(id as ItemId);
      void build().then(() => push(id as ItemId), () => undefined);
    },
    subscribe(id, fn) {
      const k = asId(id);
      const set = subs.get(k) ?? new Set();
      subs.set(k, set);
      set.add(fn);
      const l = lives.get(k);
      if (l?.out) fn({ type: 'out', data: l.out });
      fn({ type: 'state', item: last?.items.find((x) => x.id === k) });
      return () => { set.delete(fn); };
    },
  };
  return api;
}

const json = sendJson;
const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> => readJsonObject(req);

/**
 * @req FR:reactor/setup/first.@http
 */
export function createSetupRoutes(setup: SetupApi): DriverRoutes {
  return {
    async handle(req, res, path) {
      if (!path.startsWith('/api/setup')) return false;
      const method = req.method ?? 'GET';
      try {
        if (path === '/api/setup/events') {
          if (method !== 'GET') { json(res, 405, { message: 'Method not allowed.' }); return true; }
          const id = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('id') ?? '';
          asId(id);
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
          res.write(': ready\n\n');
          const off = setup.subscribe(id, (e) => res.write(sseFrame(e.type, e.type === 'out' ? e.data : e.item ?? null)));
          req.on('close', off);
          return true;
        }
        if (path === '/api/setup') { if (method !== 'GET') json(res, 405, { message: 'Method not allowed.' }); else json(res, 200, await setup.get()); return true; }
        if (method !== 'POST') { json(res, 405, { message: 'Method not allowed.' }); return true; }
        const b = await readBody(req);
        switch (path) {
          case '/api/setup/restart': { const ok = setup.restart(); json(res, ok ? 200 : 501, ok ? {} : { message: 'Reactor cannot restart itself here.' }); return true; }
          case '/api/setup/recheck': json(res, 200, await setup.recheck()); return true;
          case '/api/setup/skip': json(res, 200, await setup.skip(b.id)); return true;
          case '/api/setup/unskip': json(res, 200, await setup.unskip(b.id)); return true;
          case '/api/setup/step': setup.step(b.id); json(res, 200, {}); return true;
          case '/api/setup/option': json(res, 200, await setup.option(b.id, b.choice)); return true;
          case '/api/setup/install': json(res, 200, await setup.install(b.id, b.via)); return true;
          case '/api/setup/repos': json(res, 200, await setup.saveRepos(b.names)); return true;
          case '/api/setup/signin': json(res, 200, await setup.signin(b.id)); return true;
          case '/api/setup/input': json(res, setup.input(String(b.id), String(b.data ?? '').slice(0, 4096)) ? 200 : 409, {}); return true;
          case '/api/setup/resize': json(res, setup.resize(String(b.id), Number(b.cols) || 80, Number(b.rows) || 24) ? 200 : 409, {}); return true;
          case '/api/setup/stop': setup.stop(String(b.id)); json(res, 200, {}); return true;
          default: json(res, 404, { message: 'Not found.' }); return true;
        }
      } catch (e) {
        if (e instanceof BodyError) json(res, e.status, { message: e.message });
        else if (e instanceof SetupError) json(res, e.status, { message: e.message });
        else json(res, 502, { message: e instanceof Error ? e.message : FAILED });
        return true;
      }
    },
  };
}
