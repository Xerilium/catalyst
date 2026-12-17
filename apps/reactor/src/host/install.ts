/**
 * Installs Catalyst in a repo with a script and no AI: it runs `npx catalyst init` in a temp clone, then opens one pull request.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getToken } from '@xerilium/catalyst-queue/github';
import { ActionError } from './actions';
import { execTool } from './proc';

export interface InstallResult { number: number; url: string; branch: string }
/** The inputs of `catalyst init`. @req FR:reactor/app/host.install.inputs */
export interface InstallInput { repo: string; platform?: string[]; setup?: string }
export interface InstallApi {
  install(input: InstallInput): Promise<InstallResult>;
  /** Whether the tools an install needs run. @req FR:reactor/app/host.install.can */
  can(): Promise<{ ok: boolean; reason?: string }>;
}
/** Runs a command. A test replaces it, so nothing starts. */
export type Proc = (cmd: string, args: string[], o: { cwd?: string; env: NodeJS.ProcessEnv }) => Promise<{ code: number; out: string }>;

export const BRANCH = 'feat/install-catalyst';
/** A plain conventional commit with a capital first word after the colon. @req FR:reactor/app/host.install.title */
export const TITLE = 'feat(init): Install Catalyst';
export const PLATFORMS = ['claude', 'cursor', 'copilot', 'other'] as const;
export const SETUPS = ['auto', 'manual'] as const;

/** The body of the pull request. */
export const bodyFor = (platforms: string[], setup: string): string => `Installs Catalyst in this repo. Reactor made this change by running \`npx catalyst init\` in a script. No AI was used.

## Changes

- Adds the \`@xerilium/catalyst\` package as a dev dependency
- Runs \`catalyst init\` for: ${platforms.join(', ')} (setup: ${setup})
- Commits every file that \`catalyst init\` changed

## After you merge

Open the repo in your AI tool and run \`/catalyst:init\` to set up the product context.
`;

/** Through the launcher, so a `.cmd` tool starts on Windows and no argument splits. @req FR:reactor/app/host.launch */
const real: Proc = (cmd, args, o) => execTool(cmd, args, { ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env, maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60_000 }).then((r) => ({ code: r.code, out: `${r.out}${r.err}` }));
const tail = (s: string) => s.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);

/**
 * @req FR:reactor/app/host.install
 * @req FR:reactor/app/host.install.inputs
 * @req FR:reactor/app/host.install.title
 * @req FR:reactor/app/host.install.token
 * @req FR:reactor/app/host.install.can
 * @req FR:reactor/app/host.install.safe
 * @req FR:reactor/app/host.launch.text
 */
export function createInstall({ env, proc = real, token: tokenFn = () => getToken(env), make = () => mkdtempSync(join(tmpdir(), 'reactor-install-')), remove = (d: string) => rmSync(d, { recursive: true, force: true }), exists = existsSync, writeText = (f: string, t: string) => writeFileSync(f, t) }: {
  env: NodeJS.ProcessEnv;
  proc?: Proc;
  token?: () => Promise<string>;
  /** Makes the temp folder. */
  make?: () => string;
  remove?: (dir: string) => void;
  exists?: (path: string) => boolean;
  /** Writes the pull request body to a file. */
  writeText?: (file: string, text: string) => void;
}): InstallApi {
  return {
    async can() {
      const probes: [string, string[], string][] = [
        ['git', ['--version'], 'Git is not installed, so Reactor cannot clone the repo. Install Git, then try again.'],
        ['npx', ['--version'], 'Node.js is not installed, so Reactor cannot run `catalyst init`. Install Node.js, then try again.'],
        ['gh', ['--version'], 'The GitHub CLI is not installed, so Reactor cannot push or open the pull request. Install it from cli.github.com, then try again.'],
        ['gh', ['auth', 'status'], 'The GitHub CLI is not signed in. Run `gh auth login`, then try again.'],
      ];
      for (const [cmd, args, reason] of probes) if ((await proc(cmd, args, { env }).catch(() => ({ code: 1, out: '' }))).code !== 0) return { ok: false, reason };
      return { ok: true };
    },
    async install({ repo, platform = ['claude'], setup = 'auto' }) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      if (platform.length === 0 || platform.some((p) => !(PLATFORMS as readonly string[]).includes(p))) throw new ActionError(400, `Platforms are ${PLATFORMS.join(', ')}.`);
      if (!(SETUPS as readonly string[]).includes(setup)) throw new ActionError(400, `Setup is ${SETUPS.join(' or ')}.`);
      let token: string;
      try { token = await tokenFn(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
      const dir = make();
      const bodyFile = `${dir}.body.md`;
      const run = async (cmd: string, args: string[], extra: NodeJS.ProcessEnv = {}) => proc(cmd, args, { cwd: dir, env: { ...env, ...extra } });
      const must = async (cmd: string, args: string[], what: string, status = 502) => { const r = await run(cmd, args); if (r.code !== 0) throw new ActionError(status, `${what} ${tail(r.out)}`.trim()); return r.out; };
      try {
        const cloned = await proc('gh', ['repo', 'clone', repo, dir, '--', '--depth', '1'], { env });
        if (cloned.code !== 0) throw new ActionError(502, `Reactor could not clone ${repo}. ${tail(cloned.out)}`);
        if (exists(join(dir, '.xe', 'config', 'catalyst.json'))) throw new ActionError(409, `${repo} is a Catalyst repo already.`);
        const base = (await must('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 'Reactor could not read the branch.')).trim() || 'main';
        await must('git', ['checkout', '-b', BRANCH], 'Reactor could not make the branch.');
        const add = exists(join(dir, 'pnpm-lock.yaml')) ? ['pnpm', ['add', '-D', '@xerilium/catalyst']] as const : exists(join(dir, 'yarn.lock')) ? ['yarn', ['add', '-D', '@xerilium/catalyst']] as const : ['npm', ['install', '--save-dev', '@xerilium/catalyst']] as const;
        let pkg = await run(add[0], [...add[1]]);
        // The package registry may need the sign-in token. @req FR:reactor/app/host.install.token
        if (pkg.code !== 0) pkg = await run(add[0], [...add[1]], { NODE_AUTH_TOKEN: token });
        if (pkg.code !== 0) throw new ActionError(502, `Reactor could not add the Catalyst package. ${tail(pkg.out)}`);
        await must('npx', ['catalyst', 'init', '--platform', platform.join(','), '--setup', setup], '`catalyst init` failed.');
        await must('git', ['add', '-A'], 'Reactor could not stage the changes.');
        if (!(await must('git', ['status', '--porcelain'], 'Reactor could not read the changes.')).trim()) throw new ActionError(409, '`catalyst init` changed nothing, so there is nothing to open.');
        await must('git', ['commit', '-m', TITLE], 'Reactor could not commit.');
        const pushed = await run('git', ['push', '-u', 'origin', BRANCH]);
        if (pushed.code !== 0) throw new ActionError(/already exists|rejected/i.test(pushed.out) ? 409 : 502, /already exists|rejected/i.test(pushed.out) ? `The branch ${BRANCH} is already in ${repo}. Look for its pull request.` : `Reactor could not push. ${tail(pushed.out)}`);
        // The body has line breaks, so it goes in a file beside the clone, never as an argument.
        writeText(bodyFile, bodyFor(platform, setup));
        const pr = await must('gh', ['pr', 'create', '--repo', repo, '--head', BRANCH, '--base', base, '--title', TITLE, '--body-file', bodyFile], 'Reactor could not open the pull request.');
        const url = /https:\/\/\S+\/pull\/(\d+)/.exec(pr);
        if (!url) throw new ActionError(502, 'GitHub did not answer the pull request.');
        return { number: Number(url[1]), url: url[0], branch: BRANCH };
      } finally {
        try { remove(dir); } catch { /* a temp folder left behind is harmless */ }
        try { remove(bodyFile); } catch { /* the same */ }
      }
    },
  };
}
