/**
 * Installs or upgrades Catalyst in a repo with a script and no AI: it runs `catalyst init` in a temp clone with the package manager of the repo, then opens one pull request.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { writeTextAtomic } from './atomic';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { tokenSource } from './token';
import { installedVersion, isBehind } from '@xerilium/catalyst-queue/versions';
import { ActionError } from './actions';
import { execTool } from './proc';
import { withTrailer } from './trailer';
import { causeOf, detailLine, gitCause } from './driver/errors';
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import { binIdentity, catalystCmd, localBin, notInstalled, relTo, type BinIdentity } from './driver/deps';
import { TOOL_RUN_MS } from './limits';

/** What the label sync did: applied, each label that failed with the reason, and a note when it did not run. */
export interface LabelsResult { applied: boolean; failed: { label: string; reason: string }[]; note?: string }
export interface InstallResult { number: number; url: string; branch: string; /** Set when the owner asked for the labels. */ labels?: LabelsResult }
/**
 * What to do with a branch that an earlier run left on GitHub with no pull request: open the pull request from it, or start over on a new branch.
 * @req FR:reactor/app/host.install.branch
 */
export type BranchMode = 'reuse' | 'new';
/** The package managers an install or an upgrade can use. @req FR:reactor/app/host.install.pm */
export const PMS = ['npm', 'pnpm', 'yarn', 'bun'] as const;
export type Pm = (typeof PMS)[number];
/** The inputs of `catalyst init`, whether to sync the labels, and the package manager. @req FR:reactor/app/host.install.inputs */
export interface InstallInput { repo: string; platform?: string[]; setup?: string; labels?: boolean; branch?: BranchMode; pm?: Pm }
/** `reset` puts the upgrade branch back on the default branch first. @req FR:reactor/app/host.upgrade.options */
export type UpgradeMode = BranchMode | 'reset';
export interface UpgradeInput { repo: string; version: string; /** Same as `mode`, for an older page. */ branch?: BranchMode; mode?: UpgradeMode; pm?: Pm }
export interface InstallApi {
  install(input: InstallInput): Promise<InstallResult>;
  /** @req FR:reactor/app/host.upgrade */
  upgrade(input: UpgradeInput): Promise<InstallResult>;
  /** Whether the tools an install or an upgrade needs run. @req FR:reactor/app/host.install.can */
  can(): Promise<{ ok: boolean; reason?: string }>;
}
/** Runs a command. A test replaces it, so nothing starts. */
export type Proc = (cmd: string, args: string[], o: { cwd?: string; env: NodeJS.ProcessEnv }) => Promise<{ code: number; out: string }>;

export const BRANCH = 'feat/install-catalyst';
/** A plain conventional commit with a capital first word after the colon. @req FR:reactor/app/host.install.title */
export const TITLE = 'feat(init): Install Catalyst';
/** @req FR:reactor/app/host.upgrade.title */
export const upgradeTitle = (version: string): string => `chore(catalyst): Upgrade Catalyst to v${version}`;
export const upgradeBranch = (version: string): string => `chore/upgrade-catalyst-${version}`;
export const PLATFORMS = ['claude', 'cursor', 'copilot', 'other'] as const;
export const SETUPS = ['auto', 'manual'] as const;
/** What the clone never commits: dependencies, git data, and build output. @req FR:reactor/app/host.install.ignore */
export const IGNORE = ['node_modules/', '.git/', 'dist/', 'build/', 'out/', '.next/', '.turbo/', 'coverage/'];
const PACKAGE = '@xerilium/catalyst';

/** The body of the install pull request. */
export const bodyFor = (platforms: string[], setup: string, labels = false): string => `Installs Catalyst in this repo. Reactor made this change by running \`catalyst init\` in a script. No AI was used.

## Changes

- Adds the \`@xerilium/catalyst\` package as a dev dependency
- Runs \`catalyst init\` for: ${platforms.join(', ')} (setup: ${setup})
- Commits every file that \`catalyst init\` changed, and never \`node_modules\` or build output
${labels ? '- Applied the recommended labels to the repo on GitHub with `catalyst run sync-repo-labels` (already live; not part of this diff)\n' : ''}
## After you merge

Open the repo in your AI tool and run \`/catalyst:init\` to set up the product context.
`;

/** The body of the upgrade pull request. */
export const upgradeBodyFor = (version: string, from?: string): string => `Upgrades Catalyst in this repo${from ? ` from v${from}` : ''} to v${version}. Reactor made this change by running \`catalyst init\` in a script. No AI was used.

## Changes

- Sets the \`@xerilium/catalyst\` package to v${version}
- Runs \`catalyst init --setup manual\`, which updates the files Catalyst owns
- Commits every file that changed, and never \`node_modules\` or build output
`;

/** Through the launcher, so a `.cmd` tool starts on Windows and no argument splits. @req FR:reactor/app/host.launch */
const real: Proc = (cmd, args, o) => execTool(cmd, args, { ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env, maxBuffer: 16 * 1024 * 1024, timeout: TOOL_RUN_MS }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));
const tail = (s: string) => s.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
/** The raw output for the Details toggle: the last lines, never the whole log. */
const details = (s: string) => s.trim().split(/\r?\n/).slice(-40).join('\n').slice(-4000);
const REPO = /^[\w.-]+\/[\w.-]+$/;
export { gitCause };

/** The answer of npm, pnpm, and yarn when the registry has no such version. */
/** What a package tool prints when the registry refuses the sign-in. */
const AUTH_DENIED = /\b(?:E401|E403|ENEEDAUTH|ERR_PNPM_FETCH_40[13]|YN0041)\b|\b40[13] (?:Unauthorized|Forbidden)\b|Unable to authenticate|need auth|authentication (?:token )?(?:not provided|required)/i;
const NO_VERSION = /No matching version|ETARGET|NO_MATCHING_VERSION|notarget|Couldn't find any versions/i;

/** How each package manager adds a dev package and runs a package tool. @req FR:reactor/app/host.install.pm */
/** `root` forces the workspace root: a workspace root refuses an add without it. @req FR:reactor/app/host.install.root */
const TOOLS: Record<Pm, { add: (spec: string, o?: { berry?: boolean; root?: boolean }) => [string, string[]]; name: string }> = {
  npm: { name: 'npm', add: (s) => ['npm', ['install', '--save-dev', s]] },
  pnpm: { name: 'pnpm', add: (s, o) => ['pnpm', ['add', '-D', ...(o?.root === false ? [] : ['-w']), s]] },
  yarn: { name: 'Yarn', add: (s, o) => ['yarn', ['add', '-D', ...(o?.berry || o?.root === false ? [] : ['-W']), s]] },
  bun: { name: 'Bun', add: (s) => ['bun', ['add', '--dev', s]] },
};
/** The package manager of a lock file in the clone, or npm. */
const lockPm = (has: (file: string) => boolean): Pm => (has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm');

/**
 * A failure in short words (what failed, the cause, and what to do), with the raw output apart.
 * @req FR:reactor/app/host.install.error
 */
const failure = (status: number, message: string, out: string, extra: Record<string, unknown> = {}) => new ActionError(status, message, { ...(out.trim() ? { details: details(out) } : {}), ...extra });

/**
 * The label failures in the output of `catalyst run sync-repo-labels`, one for each label.
 * @req FR:reactor/app/host.install.labels
 */
export function parseLabels(out: string): LabelsResult {
  const skipped = /Labels: skipped\.?\s*(.+)$/m.exec(out);
  if (skipped) return { applied: false, failed: [], note: skipped[1]!.trim() };
  const failed: LabelsResult['failed'] = [];
  for (const m of out.matchAll(/couldn't (?:set up|merge) (.+?)(?: into .+?)? \((.+?)\)\.\s/g)) failed.push({ label: m[1]!.trim(), reason: m[2]!.trim() });
  return { applied: true, failed };
}

/**
 * @req FR:reactor/app/host.install
 * @req FR:reactor/app/host.install.inputs
 * @req FR:reactor/app/host.install.title
 * @req FR:reactor/app/host.install.token
 * @req FR:reactor/app/host.install.can
 * @req FR:reactor/app/host.install.safe
 * @req FR:reactor/app/host.install.ignore
 * @req FR:reactor/app/host.install.labels
 * @req FR:reactor/app/host.upgrade
 * @req FR:reactor/app/host.upgrade.safe
 * @req FR:reactor/app/host.install.branch
 * @req FR:reactor/app/host.install.error
 * @req FR:reactor/app/host.launch.text
 */
export function createInstall({ env, names, proc = real, token: tokenFn = () => tokenSource(env).get(), make = () => mkdtempSync(join(tmpdir(), 'reactor-install-')), remove = (d: string) => rmSync(d, { recursive: true, force: true }), exists = existsSync, writeText = (f: string, t: string) => { writeTextAtomic(f, t, { mode: 0o644 }); }, readText = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return undefined; } }, identify = (bin: string) => binIdentity(bin) }: {
  env: NodeJS.ProcessEnv;
  /** The saved friendly names of repos, so a message says the name the owner knows. */
  names?: () => string | undefined;
  proc?: Proc;
  token?: () => Promise<string>;
  /** Makes the temp folder. */
  make?: () => string;
  remove?: (dir: string) => void;
  exists?: (path: string) => boolean;
  /** Writes a file, such as the pull request body. */
  writeText?: (file: string, text: string) => void;
  /** Reads a file of the clone; undefined when it is not there. */
  readText?: (file: string) => string | undefined;
  /** Where the `catalyst` bin of the clone comes from. */
  identify?: (bin: string) => BinIdentity;
}): InstallApi {
  const label = (repo: string) => repoLabel(repo, names?.());
  const signIn = async () => { try { return await tokenFn(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); } };

  /** The branches on GitHub whose name starts with `branch`. */
  const refsOf = async (repo: string, branch: string): Promise<string[]> => {
    const r = await proc('gh', ['api', `repos/${repo}/git/matching-refs/heads/${branch}`], { env }).catch(() => ({ code: 1, out: '' }));
    if (r.code !== 0) return [];
    try { return (JSON.parse(r.out) as { ref?: string }[]).map((x) => (x.ref ?? '').replace(/^refs\/heads\//, '')).filter(Boolean); } catch { return []; }
  };
  /** The open pull request from a branch, if any. */
  const openPr = async (repo: string, branch: string): Promise<{ number: number; url: string } | undefined> => {
    const r = await proc('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'number,url', '--limit', '1'], { env }).catch(() => ({ code: 1, out: '' }));
    try { const [pr] = JSON.parse(r.out) as { number?: number; url?: string }[]; return pr?.number && pr.url ? { number: pr.number, url: pr.url } : undefined; } catch { return undefined; }
  };
  /** Opens the pull request from a branch that is already on GitHub. */
  const openFrom = async (o: { repo: string; branch: string; title: string; body: string }): Promise<InstallResult> => {
    const dir = make();
    const bodyFile = `${dir}.body.md`;
    try {
      const base = (await proc('gh', ['repo', 'view', o.repo, '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], { env })).out.trim() || 'main';
      writeText(bodyFile, o.body);
      const pr = await proc('gh', ['pr', 'create', '--repo', o.repo, '--head', o.branch, '--base', base, '--title', o.title, '--body-file', bodyFile], { env });
      const url = pr.code === 0 ? /https:\/\/\S+\/pull\/(\d+)/.exec(pr.out) : null;
      if (!url) throw failure(502, `GitHub did not open the PR from ${o.branch}.`, pr.out);
      return { number: Number(url[1]), url: url[0], branch: o.branch };
    } finally {
      for (const d of [dir, bodyFile]) { try { remove(d); } catch { /* a temp folder left behind is harmless */ } }
    }
  };

  /**
   * The shared script: branch check, clone, branch, ignore, package, init, stage, commit, push, and pull request. `mid` runs in the clone after init and before the commit.
   * @req FR:reactor/app/host.install.branch
   * @req FR:reactor/app/host.install.error
   */
  const script = async (o: { repo: string; /** What the run does, for its generic failure. */ verb: 'install' | 'upgrade'; branch: string; mode?: UpgradeMode; pm?: Pm; title: string; spec: string; init: string[]; body: (from?: string) => string; reuseBody: string; check: (dir: string) => string | undefined; mid?: (exec: (args: string[]) => Promise<{ code: number; out: string }>) => Promise<void> }): Promise<InstallResult> => {
    if (o.pm !== undefined && !(PMS as readonly string[]).includes(o.pm)) throw new ActionError(400, `Package managers are ${PMS.join(', ')}.`);
    // A picked tool other than npm must run before anything changes. @req FR:reactor/app/host.install.pm
    if (o.pm && o.pm !== 'npm' && (await proc(o.pm, ['--version'], { env }).catch(() => ({ code: 1, out: '' }))).code !== 0) throw new ActionError(412, 'The tool you picked is not installed. Install it or pick another, then try again.', { code: 'pm-missing' });
    const token = await signIn();
    // An earlier run may have left the branch: never fail at a dead end. @req FR:reactor/app/host.install.branch
    let branch = o.branch;
    const taken = await refsOf(o.repo, o.branch);
    // A reset starts the branch again from the default branch and pushes over it, even with a PR open: the PR follows the branch. @req FR:reactor/app/host.upgrade.options
    const reset = o.mode === 'reset' && taken.includes(o.branch);
    const openAlready = reset ? await openPr(o.repo, o.branch) : undefined;
    if (taken.includes(o.branch) && !reset) {
      const pr = await openPr(o.repo, o.branch);
      if (pr) throw new ActionError(409, `A PR from ${o.branch} is already open in ${o.repo}.`, { code: 'pr-open', branch: o.branch, pr });
      if (o.mode === 'reuse') return openFrom({ repo: o.repo, branch: o.branch, title: o.title, body: o.reuseBody });
      if (o.mode !== 'new') throw new ActionError(409, `The branch ${o.branch} is already in ${label(o.repo)} with no PR.`, { code: 'branch-exists', branch: o.branch });
      let n = 2;
      while (taken.includes(`${o.branch}-${n}`)) n++;
      branch = `${o.branch}-${n}`;
    }
    const dir = make();
    const bodyFile = `${dir}.body.md`;
    // gh reads this empty folder during init, so init has no GitHub sign-in and changes no label. @req FR:reactor/app/host.install.labels
    const ghOff = `${dir}.gh`;
    const run = async (cmd: string, args: string[], extra: NodeJS.ProcessEnv = {}) => proc(cmd, args, { cwd: dir, env: { ...env, ...extra } });
    /** A failed package or `catalyst` step: its cause, else the generic sentence, with the first error line as details. */
    const step = (cause: string | undefined, out: string) => { const line = detailLine(out); return new ActionError(502, cause ?? `Could not ${o.verb} Catalyst in ${label(o.repo)}.`, { ...(line ? { details: line } : {}), ...(cause ? {} : { generic: true }) }); };
    const must = async (cmd: string, args: string[], what: string, status = 502, extra: NodeJS.ProcessEnv = {}) => { const r = await run(cmd, args, extra); if (r.code !== 0) throw failure(status, what, r.out); return r.out; };
    try {
      const cloned = await proc('gh', ['repo', 'clone', o.repo, dir, '--', '--depth', '1'], { env });
      if (cloned.code !== 0) throw failure(502, gitCause(cloned.out) ?? `Could not clone ${label(o.repo)}.`, cloned.out);
      const from = o.check(dir);
      const base = (await must('git', ['rev-parse', '--abbrev-ref', 'HEAD'], `Reactor could not read the default branch of ${label(o.repo)}.`)).trim() || 'main';
      await must('git', ['checkout', '-b', branch], `Reactor could not create the branch ${branch}.`);
      // Local only: the clone never stages these, and the repo's own rules stay as they are. @req FR:reactor/app/host.install.ignore
      const exclude = join(dir, '.git', 'info', 'exclude');
      const had = readText(exclude) ?? '';
      writeText(exclude, `${had}${had && !had.endsWith('\n') ? '\n' : ''}# Reactor\n${IGNORE.join('\n')}\n`);
      const ignore = join(dir, '.gitignore');
      const rules = readText(ignore);
      if (!/^\s*\/?node_modules\/?(\*\*?)?\s*$/m.test(rules ?? '')) writeText(ignore, `${rules ?? ''}${rules && !rules.endsWith('\n') ? '\n' : ''}node_modules/\n`);
      // The owner's pick, else the lock file of the clone. @req FR:reactor/app/host.install.pm
      const pm: Pm = o.pm ?? lockPm((f) => exists(join(dir, f)));
      const tool = TOOLS[pm];
      // The root flag only inside a workspace: pnpm refuses it elsewhere. @req FR:reactor/app/host.install.root
      const root = exists(join(dir, 'pnpm-workspace.yaml')) || /"workspaces"\s*:/.test(readText(join(dir, 'package.json')) ?? '');
      const berry = exists(join(dir, '.yarnrc.yml'));
      let add = tool.add(o.spec, { berry, root });
      let pkg = await run(add[0], add[1]);
      // A workspace marker the check missed: the tool says the flag needs a workspace, so the second try drops it.
      if (pkg.code !== 0 && /may only be used inside a workspace|ERR_PNPM_NOT_IN_WORKSPACE/i.test(pkg.out)) { add = tool.add(o.spec, { berry, root: false }); pkg = await run(add[0], add[1]); }
      // Only a denied sign-in gets the token, and no script of a package runs while it is there. @req FR:reactor/app/host.install.token
      if (pkg.code !== 0 && AUTH_DENIED.test(pkg.out)) pkg = await run(add[0], berry && pm === 'yarn' ? add[1] : [...add[1], '--ignore-scripts'], { NODE_AUTH_TOKEN: token, npm_config_ignore_scripts: 'true', YARN_ENABLE_SCRIPTS: 'false' });
      if (pkg.code !== 0) {
        const version = /@(\d+\.\d+\.\d+)$/.exec(o.spec)?.[1];
        // The cause only when the output shows it, else a plain sentence; never a guess. @req FR:reactor/sweep-driver/cause
        throw step(version && NO_VERSION.test(pkg.out) ? `Catalyst ${version} is not published yet.` : causeOf(pkg.out), pkg.out);
      }
      // The copy the add step put in the clone, with no download; with none, a plain cause. @req FR:reactor/sweep-driver/status.deps
      if (!exists(localBin(dir))) throw step(notInstalled(label(o.repo)), pkg.out);
      // The bin must be the package just added, not another package with a `catalyst` bin. @req FR:reactor/sweep-driver/status.deps.version
      const want = (() => { try { return (JSON.parse(readText(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json')) ?? '{}') as { version?: string }).version; } catch { return undefined; } })();
      const ver = catalystCmd(pm, ['--version']);
      const said = await run(ver[0], ver[1]);
      // Only a bin that comes from another package is wrong; a different printed version is not. @req FR:reactor/sweep-driver/status.deps.identity
      const id = identify(localBin(dir));
      const ran = /\d+\.\d+\.\d+(?:-[\w.]+)?/.exec(said.out)?.[0];
      const evidence = `${id.at ? `The command ${relTo(dir, localBin(dir))} resolves to ${relTo(dir, id.at)}. ` : ''}\`${ver.flat().join(' ')}\` ${said.code === 0 ? `printed ${ran ?? 'no version'}` : `failed: ${said.out.trim().split(/\r?\n/)[0] || 'no output'}`}. Package @xerilium/catalyst ${want ?? 'none'}.`;
      if (id.ours === false) throw step(`${o.repo} has a different catalyst command. Remove that package, then try again.`, evidence);
      if (!want) throw step(`Catalyst did not install correctly in ${o.repo}. Try again.`, evidence);
      if (said.code !== 0) throw step(`Catalyst in ${o.repo} did not start. Try again, or report a bug.`, evidence);
      const init = catalystCmd(pm, ['init', ...o.init]);
      const inited = await run(init[0], init[1], { GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '', GH_CONFIG_DIR: ghOff });
      if (inited.code !== 0) throw step(causeOf(inited.out, label(o.repo)), inited.out);
      if (o.mid) await o.mid((args) => { const [cmd, a] = catalystCmd(pm, args[0] === 'catalyst' ? args.slice(1) : args); return run(cmd, a); });
      await must('git', ['add', '-A'], 'Reactor could not stage the changes.');
      const staged = (await must('git', ['diff', '--cached', '--name-only'], 'Reactor could not read the changes.')).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (staged.length === 0) throw new ActionError(409, '`catalyst init` changed nothing.');
      const deps = staged.find((p) => /(^|\/)node_modules\//.test(p));
      if (deps) throw new ActionError(500, `Setup stopped before it committed ${deps}. Report a bug.`);
      // @req FR:reactor/app/host.trailer
      await must('git', ['commit', '-m', withTrailer(o.title)], 'Reactor could not commit the changes.');
      // Only the upgrade branch of a reset is forced, and only if no one pushed to it since the check.
      const pushed = await run('git', reset ? ['push', '--force-with-lease', '-u', 'origin', branch] : ['push', '-u', 'origin', branch]);
      if (pushed.code !== 0) {
        // Another run pushed the branch since the check.
        if (/already exists|rejected/i.test(pushed.out)) throw failure(409, `The branch ${branch} is already in ${label(o.repo)} with no PR.`, pushed.out, { code: 'branch-exists', branch });
        throw failure(502, gitCause(pushed.out) ?? `Could not push ${branch} to ${label(o.repo)}.`, pushed.out);
      }
      if (openAlready) return { number: openAlready.number, url: openAlready.url, branch };
      // The body has line breaks, so it goes in a file beside the clone, never as an argument.
      writeText(bodyFile, o.body(from));
      const pr = await must('gh', ['pr', 'create', '--repo', o.repo, '--head', branch, '--base', base, '--title', o.title, '--body-file', bodyFile], `GitHub did not open the PR from ${branch}.`);
      const url = /https:\/\/\S+\/pull\/(\d+)/.exec(pr);
      if (!url) throw failure(502, `GitHub did not answer the PR link for ${branch}.`, pr);
      return { number: Number(url[1]), url: url[0], branch };
    } finally {
      for (const d of [dir, bodyFile, ghOff]) { try { remove(d); } catch { /* a temp folder left behind is harmless */ } }
    }
  };

  return {
    async can() {
      const probes: [string, string[], string][] = [
        ['git', ['--version'], 'Git is not installed. Reactor needs it to clone the repo. Install Git, then try again.'],
        ['npx', ['--version'], 'Node.js is not installed. Reactor needs it to set up Catalyst. Install Node.js, then try again.'],
        ['gh', ['--version'], 'The GitHub CLI is not installed. Reactor needs it to open the PR. Install it from cli.github.com, then try again.'],
        ['gh', ['auth', 'status'], 'The GitHub CLI is not signed in. Run `gh auth login`, then try again.'],
      ];
      for (const [cmd, args, reason] of probes) if ((await proc(cmd, args, { env }).catch(() => ({ code: 1, out: '' }))).code !== 0) return { ok: false, reason };
      return { ok: true };
    },
    async install({ repo, platform = ['claude'], setup = 'auto', labels = true, branch, pm }) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      if (platform.length === 0 || platform.some((p) => !(PLATFORMS as readonly string[]).includes(p))) throw new ActionError(400, `Platforms are ${PLATFORMS.join(', ')}.`);
      if (!(SETUPS as readonly string[]).includes(setup)) throw new ActionError(400, `Setup is ${SETUPS.join(' or ')}.`);
      let synced: LabelsResult | undefined;
      const r = await script({
        repo, verb: 'install', branch: BRANCH, ...(branch ? { mode: branch } : {}), ...(pm ? { pm } : {}), title: TITLE, spec: PACKAGE, init: ['--platform', platform.join(','), '--setup', setup], body: () => bodyFor(platform, setup, labels), reuseBody: bodyFor(platform, setup),
        check: (dir) => { if (exists(join(dir, '.xe', 'config', 'catalyst.json'))) throw new ActionError(409, `${repo} is a Catalyst repo already.`); return undefined; },
        // Catalyst's own label sync, with the owner's GitHub sign-in; a failure is reported and never stops the pull request. @req FR:reactor/app/host.install.labels
        mid: labels ? async (exec) => {
          const out = await exec(['catalyst', 'run', 'sync-repo-labels']).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
          synced = out.code === 0 ? parseLabels(out.out) : { applied: false, failed: [], note: tail(out.out) || '`catalyst run sync-repo-labels` failed.' };
        } : undefined,
      });
      return synced ? { ...r, labels: synced } : r;
    },
    async upgrade({ repo, version, branch, mode = branch, pm }) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new ActionError(400, 'The version must be X.Y.Z.');
      return script({
        repo, verb: 'upgrade', branch: upgradeBranch(version), ...(mode ? { mode } : {}), ...(pm ? { pm } : {}), title: upgradeTitle(version), spec: `${PACKAGE}@${version}`, init: ['--setup', 'manual'], body: (from) => upgradeBodyFor(version, from), reuseBody: upgradeBodyFor(version),
        // @req FR:reactor/app/host.upgrade.safe
        check: (dir) => {
          if (!exists(join(dir, '.xe', 'config', 'catalyst.json'))) throw new ActionError(409, `${repo} does not use Catalyst yet. Install it first.`);
          const at = installedVersion({ packageJson: readText(join(dir, 'package.json')), packageLock: readText(join(dir, 'package-lock.json')), pnpmLock: readText(join(dir, 'pnpm-lock.yaml')) })?.version;
          if (at && !isBehind(at, version)) throw new ActionError(409, `${repo} is up to date.`, { code: 'up-to-date', version: at });
          return at;
        },
      });
    },
  };
}
