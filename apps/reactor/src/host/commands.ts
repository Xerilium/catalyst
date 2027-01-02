/**
 * The commands and skills the owner has, each with its source and its platform, from every agent platform found on the machine.
 * It reads folder and file names, settings files, and git config files only, never the body of a command or skill.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Where a suggestion comes from. */
export type CommandSource = 'repo' | 'user' | 'plugin' | 'builtin';
export interface Suggestion { name: string; source: CommandSource; /** The plugin name, for a plugin source. */ plugin?: string; /** The id of the platform that has it. */ platform: string }
/** A platform found on the machine: whether Reactor can run it yet, and why not. */
export interface PlatformInfo { id: string; name: string; runs: boolean; reason?: string }
export interface RepoCommands { /** The local clone; none when Reactor found no clone. */ path?: string; /** Where to clone it, when no clone was found and a checkouts folder is set. */ clone?: string; commands: Suggestion[] }
export interface CommandsView { /** The platforms found, Claude Code first. */ platforms: PlatformInfo[]; commands: Suggestion[]; repos: Record<string, RepoCommands> }
export interface CommandsApi { list(repos?: string[]): CommandsView }

/** One agent platform's way to find commands. `found` says whether the platform is on the machine. */
export interface CommandsProvider { platform: PlatformInfo; found(): boolean; user(): Suggestion[]; repo(path: string): Suggestion[] }

/** The Claude Code built-in commands that fit a PR step. */
export const CLAUDE_BUILT_INS = ['/review', '/security-review'];
/** The code folders under the home folder where a clone is looked for, after the checkouts folder. */
export const CODE_FOLDERS = ['dev', 'src', 'code', 'repos', 'projects', 'git', 'GitHub', join('source', 'repos'), join('Documents', 'GitHub')];
/** A platform with no runner in Reactor yet: its commands are suggestions only. */
const noRunner = (id: string, name: string): PlatformInfo => ({ id, name, runs: false, reason: `Reactor cannot run ${name} yet.` });
/** The platforms Reactor knows, in the order they show. Only Claude Code has a runner. @req FR:reactor/app/host.commands.platform */
export const PLATFORMS: PlatformInfo[] = [{ id: 'claude', name: 'Claude Code', runs: true }, noRunner('cursor', 'Cursor'), noRunner('codex', 'Codex'), noRunner('copilot', 'GitHub Copilot')];

const dirs = (p: string): string[] => { try { return readdirSync(p).filter((n) => { try { return statSync(join(p, n)).isDirectory(); } catch { return false; } }); } catch { return []; } };
const files = (p: string): string[] => { try { return readdirSync(p); } catch { return []; } };
const text = (p: string): string | undefined => { try { return readFileSync(p, 'utf8'); } catch { return undefined; } };
const json = (p: string): unknown => { const t = text(p); if (t === undefined) return undefined; try { return JSON.parse(t) as unknown; } catch { return undefined; } };
const isMd = (n: string) => n.endsWith('.md') && !n.startsWith('.');
const byName = (a: Suggestion, b: Suggestion) => a.name.localeCompare(b.name);
const skillsIn = (root: string): string[] => dirs(root).filter((d) => files(join(root, d)).includes('SKILL.md'));
const commandsIn = (root: string, ext = '.md'): string[] => files(root).filter((n) => isMd(n) && n.endsWith(ext)).map((f) => f.slice(0, -ext.length));
/** Names as suggestions of one source and platform, sorted. */
const as = (names: string[], source: CommandSource, platform: string): Suggestion[] => names.map((name) => ({ name, source, platform })).sort(byName);
/** The commands and skills in one `.claude`-like folder. */
const own = (root: string, source: CommandSource): Suggestion[] => as([...commandsIn(join(root, 'commands')), ...skillsIn(join(root, 'skills'))].map((n) => `/${n}`), source, 'claude');
const pluginItems = (base: string, plugin: string): Suggestion[] => [...commandsIn(join(base, 'commands')), ...skillsIn(join(base, 'skills'))].map((n) => ({ name: `/${plugin}:${n}`, source: 'plugin' as const, plugin, platform: 'claude' })).sort(byName);
const enabled = (settings: unknown): string[] => {
  const e = (settings as { enabledPlugins?: Record<string, unknown> } | undefined)?.enabledPlugins;
  return e && typeof e === 'object' ? Object.entries(e).filter(([, on]) => on === true).map(([k]) => k) : [];
};

/**
 * The Claude Code provider: user commands and skills, the plugins the settings enable, and the built-ins.
 * @req FR:reactor/app/host.commands.claude
 */
export function claudeProvider({ root }: { root: string }): CommandsProvider {
  type Install = { scope?: string; installPath?: string; projectPath?: string };
  const installs = (): Record<string, Install[]> => {
    const j = json(join(root, 'plugins', 'installed_plugins.json')) as { plugins?: Record<string, Install[]> } | undefined;
    return j?.plugins && typeof j.plugins === 'object' ? j.plugins : {};
  };
  /** The install folder of a plugin key `name@market`: the path the install file names, else the newest cache folder. */
  const pathOf = (key: string, project?: string): string | undefined => {
    const list = (installs()[key] ?? []).filter((x) => typeof x.installPath === 'string');
    const hit = (project ? list.find((x) => x.projectPath === project) : undefined) ?? list.find((x) => x.scope === 'user') ?? list[0];
    if (hit?.installPath) return hit.installPath;
    const [name = '', market = ''] = key.split('@');
    const dir = join(root, 'plugins', 'cache', market, name);
    const newest = dirs(dir).map((v) => ({ v, at: (() => { try { return statSync(join(dir, v)).mtimeMs; } catch { return 0; } })() })).sort((a, b) => b.at - a.at)[0];
    return newest ? join(dir, newest.v) : undefined;
  };
  const plugins = (keys: string[], project?: string): Suggestion[] => keys.flatMap((k) => { const p = pathOf(k, project); return p ? pluginItems(p, k.split('@')[0] ?? k) : []; });
  return {
    platform: PLATFORMS[0]!,
    // Reactor runs Claude Code, so it always shows, with its built-ins.
    found: () => true,
    user: () => [...own(root, 'user'), ...plugins(enabled(json(join(root, 'settings.json')))), ...CLAUDE_BUILT_INS.map((name) => ({ name, source: 'builtin' as const, platform: 'claude' }))],
    repo: (path) => {
      const keys = [...new Set([...enabled(json(join(path, '.claude', 'settings.json'))), ...enabled(json(join(path, '.claude', 'settings.local.json')))])];
      return [...own(join(path, '.claude'), 'repo'), ...plugins(keys, path)];
    },
  };
}

/**
 * The Cursor provider: `.cursor/commands` in the home folder and in a repo.
 * @req FR:reactor/app/host.commands.others
 */
export function cursorProvider({ home }: { home: string }): CommandsProvider {
  const cmds = (root: string, source: CommandSource) => as(commandsIn(join(root, '.cursor', 'commands')).map((n) => `/${n}`), source, 'cursor');
  return { platform: PLATFORMS[1]!, found: () => existsSync(join(home, '.cursor')), user: () => cmds(home, 'user'), repo: (path) => cmds(path, 'repo') };
}

/**
 * The Codex provider: the prompts of `CODEX_HOME` as `/prompts:{name}`, and its skills as `$name`; a repo's `.codex/skills`.
 * @req FR:reactor/app/host.commands.others
 */
export function codexProvider({ root }: { root: string }): CommandsProvider {
  return {
    platform: PLATFORMS[2]!,
    found: () => existsSync(root),
    user: () => as([...skillsIn(join(root, 'skills')).map((n) => `$${n}`), ...commandsIn(join(root, 'prompts')).map((n) => `/prompts:${n}`)], 'user', 'codex'),
    repo: (path) => as(skillsIn(join(path, '.codex', 'skills')).map((n) => `$${n}`), 'repo', 'codex'),
  };
}

/**
 * The GitHub Copilot provider: `~/.copilot/skills`; a repo's `.github/prompts/*.prompt.md` and `.github/skills`.
 * @req FR:reactor/app/host.commands.others
 */
export function copilotProvider({ home }: { home: string }): CommandsProvider {
  return {
    platform: PLATFORMS[3]!,
    found: () => existsSync(join(home, '.copilot')),
    user: () => as(skillsIn(join(home, '.copilot', 'skills')).map((n) => `/${n}`), 'user', 'copilot'),
    repo: (path) => as([...commandsIn(join(path, '.github', 'prompts'), '.prompt.md'), ...skillsIn(join(path, '.github', 'skills'))].map((n) => `/${n}`), 'repo', 'copilot'),
  };
}

/** The `origin` URL in a git config text. */
const originOf = (config: string): string | undefined => {
  let inOrigin = false;
  for (const line of config.split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line);
    if (head) { inOrigin = /^remote\s+"origin"$/.test(head[1]!.trim()); continue; }
    const url = inOrigin ? /^\s*url\s*=\s*(.+?)\s*$/.exec(line) : null;
    if (url) return url[1];
  }
  return undefined;
};
/** The git config file of a clone: `.git/config`, or for a worktree the config of its common folder. */
const gitConfig = (dir: string): string | undefined => {
  const dot = join(dir, '.git');
  let isDir = false;
  try { isDir = statSync(dot).isDirectory(); } catch { return undefined; }
  if (isDir) return text(join(dot, 'config'));
  const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(text(dot) ?? '')?.[1];
  if (!pointer) return undefined;
  const gitdir = isAbsolute(pointer) ? pointer : resolve(dir, pointer);
  const common = text(join(gitdir, 'commondir'))?.trim();
  return text(join(common ? resolve(gitdir, common) : gitdir, 'config'));
};
const sameRepo = (url: string, repo: string) => {
  const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url);
  return !!m && `${m[1]}/${m[2]}`.toLowerCase() === repo.toLowerCase();
};

/**
 * The local clone of `owner/repo`: in the checkouts folder, then in the code folders of the home folder, as `{folder}/{name}` or `{folder}/{owner}/{name}`.
 * A folder counts only when its `origin` remote is that repo.
 * @req FR:reactor/app/host.commands.repo
 */
export function findClone(repo: string, { checkouts, home }: { checkouts: string; home: string }): string | undefined {
  const [owner = '', name = ''] = repo.split('/');
  if (!owner || !name) return undefined;
  const roots = [...(checkouts ? [checkouts] : []), ...CODE_FOLDERS.map((f) => join(home, f))];
  for (const root of roots) for (const dir of [join(root, name), join(root, owner, name)]) {
    const url = originOf(gitConfig(dir) ?? '');
    if (url && sameRepo(url, repo)) return dir;
  }
  return undefined;
}

/**
 * Every provider reads; a platform shows when it is on the machine or a clone has its commands.
 * @req FR:reactor/app/host.commands
 * @req FR:reactor/app/host.commands.platform
 * @req FR:reactor/app/host.commands.repo
 */
export function createCommands({ env = process.env, home = homedir(), checkouts = () => '' }: { env?: NodeJS.ProcessEnv; home?: string; /** The checkouts folder; empty for none. */ checkouts?: () => string } = {}): CommandsApi {
  const providers = [claudeProvider({ root: env.CLAUDE_CONFIG_DIR || join(home, '.claude') }), cursorProvider({ home }), codexProvider({ root: env.CODEX_HOME || join(home, '.codex') }), copilotProvider({ home })];
  return {
    list(repos = []) {
      const out: Record<string, RepoCommands> = {};
      const base = checkouts();
      const seen = new Set(providers.filter((p) => p.found()).map((p) => p.platform.id));
      for (const repo of new Set(repos.filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)))) {
        const path = findClone(repo, { checkouts: base, home });
        const commands = path ? providers.flatMap((p) => p.repo(path)) : [];
        for (const c of commands) seen.add(c.platform);
        out[repo] = path ? { path, commands } : { ...(base ? { clone: join(base, repo.split('/')[1]!) } : {}), commands: [] };
      }
      const found = providers.filter((p) => seen.has(p.platform.id));
      return { platforms: found.map((p) => p.platform), commands: found.flatMap((p) => p.user()), repos: out };
    },
  };
}

/**
 * The review and update commands a repo can run, from the commands the host found: the user's, the plugins', and the repo's own, such as `/pr-review` or `/team:pr-update`.
 * A step with no such command is done by the agent, so the guidance of a Loop never names one that is missing.
 * @req FR:reactor/actions/dispatch.command.loop
 */
export function installedPrCommands(view: CommandsView, repo: string): { review?: string; update?: string } {
  const names = [...(view.repos[repo]?.commands ?? []), ...view.commands].map((c) => c.name).filter((n) => !n.startsWith('/catalyst:'));
  const find = (step: 'review' | 'update') => names.find((n) => new RegExp(`^/(?:[\\w.-]+:)?pr-${step}$`).test(n));
  const review = find('review');
  const update = find('update');
  return { ...(review ? { review: `${review} {pr}` } : {}), ...(update ? { update: `${update} {pr}` } : {}) };
}
