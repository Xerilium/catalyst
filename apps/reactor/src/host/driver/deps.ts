/**
 * The install of a repo's own dependencies before Reactor runs `catalyst` in it, so npx never fetches an unrelated package of the same name.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { causeOf, detailLine } from './errors';
import { trim } from './memory';

/** The most folders whose install is kept. */
const MAX_DIRS = 100;

export type DepsExec = (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ code: number; out: string }>;
/** A folder ready for `catalyst`: the command that runs the copy of the repo. */
export type DepsResult = { ok: true; cmd: (args: string[]) => [string, string[]] } | { ok: false; error: string; details?: string; output: string };

/** The install command of each package manager, by the lock file that names it. @req FR:reactor/sweep-driver/status.deps */
export type Pm = 'npm' | 'pnpm' | 'yarn' | 'bun';
const LOCKS: [string, Pm, string[]][] = [
  ['pnpm-lock.yaml', 'pnpm', ['install']],
  ['yarn.lock', 'yarn', ['install']],
  ['bun.lockb', 'bun', ['install']],
  ['bun.lock', 'bun', ['install']],
  ['package-lock.json', 'npm', ['install']],
];

/** The install command of the repo in `dir`: the one its lock file names, else npm. */
export function installOf(dir: string, exists: (p: string) => boolean = existsSync): [Pm, string[]] {
  const hit = LOCKS.find(([f]) => exists(join(dir, f)));
  return hit ? [hit[1], hit[2]] : ['npm', ['install']];
}

/**
 * The `catalyst` command a customer runs with each package manager; `npx --no` never downloads, so npx cannot fall back to the registry or its own cache.
 * @req FR:reactor/sweep-driver/status.deps
 */
export const catalystCmd = (pm: Pm, args: string[]): [string, string[]] =>
  pm === 'pnpm' ? ['pnpm', ['exec', 'catalyst', ...args]] : pm === 'yarn' ? ['yarn', ['catalyst', ...args]] : pm === 'bun' ? ['bunx', ['catalyst', ...args]] : ['npx', ['--no', 'catalyst', ...args]];
/** The `catalyst` bin that the install of the repo puts in `dir`; with none, the repo has no copy of its own. */
export const localBin = (dir: string, platform: NodeJS.Platform = process.platform): string => join(dir, 'node_modules', '.bin', platform === 'win32' ? 'catalyst.cmd' : 'catalyst');
/** The plain cause when the repo has no Catalyst of its own. @req FR:reactor/sweep-driver/cause */
export const notInstalled = (repo: string): string => `Catalyst is not installed in ${repo}.`;

/**
 * Installs the dependencies of a folder once, unless Catalyst is in its `node_modules` already.
 * A failure names its cause only when the output shows it.
 * @req FR:reactor/sweep-driver/status.deps
 * @req FR:reactor/sweep-driver/cause
 */
export function createDeps({ exists = existsSync, platform = process.platform }: { exists?: (p: string) => boolean; platform?: NodeJS.Platform } = {}) {
  const done = new Map<string, Promise<DepsResult>>();
  return {
    ensure(dir: string, repo: string, exec: DepsExec, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<DepsResult> {
      const bin = localBin(dir, platform);
      const pm = installOf(dir, exists)[0];
      // After the install, a missing copy is a plain cause, not a retry. @req FR:reactor/sweep-driver/cause
      const ready = (): DepsResult => (exists(bin) ? { ok: true, cmd: (args) => catalystCmd(pm, args) } : { ok: false, error: notInstalled(repo), output: '' });
      if (exists(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'))) return Promise.resolve(ready());
      const hit = done.get(dir);
      if (hit) return hit;
      const [cmd, args] = installOf(dir, exists);
      const p = exec(cmd, args, { cwd: dir, env, ...(signal ? { signal } : {}) })
        .catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }))
        .then((r): DepsResult => {
          if (r.code === 0) return ready();
          const details = detailLine(r.out);
          return { ok: false, error: causeOf(r.out, repo) ?? `Could not install the dependencies of ${repo}.`, output: r.out, ...(details ? { details } : {}) };
        });
      done.set(dir, p);
      // A worktree is new for each run, so only the last folders stay. @req FR:reactor/sweep-driver/memory.caps
      trim(done, MAX_DIRS);
      // A failed install may work on the next run, so only a good one is kept.
      void p.then((r) => { if (!r.ok) done.delete(dir); });
      return p;
    },
  };
}
