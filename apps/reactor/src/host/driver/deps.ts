/**
 * The install of a repo's own dependencies before Reactor runs `catalyst` in it, so npx never fetches an unrelated package of the same name.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { causeOf, detailLine } from './errors';

export type DepsExec = (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ code: number; out: string }>;
export type DepsResult = { ok: true } | { ok: false; error: string; details?: string; output: string };

/** The install command of each package manager, by the lock file that names it. @req FR:reactor/sweep-driver/status.deps */
const LOCKS: [string, string, string[]][] = [
  ['pnpm-lock.yaml', 'pnpm', ['install']],
  ['yarn.lock', 'yarn', ['install']],
  ['bun.lockb', 'bun', ['install']],
  ['bun.lock', 'bun', ['install']],
  ['package-lock.json', 'npm', ['install']],
];

/** The install command of the repo in `dir`: the one its lock file names, else npm. */
export function installOf(dir: string, exists: (p: string) => boolean = existsSync): [string, string[]] {
  const hit = LOCKS.find(([f]) => exists(join(dir, f)));
  return hit ? [hit[1], hit[2]] : ['npm', ['install']];
}

/** The `catalyst` command that runs only the copy in the repo: `npx --no` never fetches a package. @req FR:reactor/sweep-driver/status.deps */
export const catalystCmd = (args: string[]): [string, string[]] => ['npx', ['--no', 'catalyst', ...args]];

/**
 * Installs the dependencies of a folder once, unless Catalyst is in its `node_modules` already.
 * A failure names its cause only when the output shows it.
 * @req FR:reactor/sweep-driver/status.deps
 * @req FR:reactor/sweep-driver/cause
 */
export function createDeps({ exists = existsSync }: { exists?: (p: string) => boolean } = {}) {
  const done = new Map<string, Promise<DepsResult>>();
  return {
    ensure(dir: string, repo: string, exec: DepsExec, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<DepsResult> {
      if (exists(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'))) return Promise.resolve({ ok: true });
      const hit = done.get(dir);
      if (hit) return hit;
      const [cmd, args] = installOf(dir, exists);
      const p = exec(cmd, args, { cwd: dir, env, ...(signal ? { signal } : {}) })
        .catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }))
        .then((r): DepsResult => {
          if (r.code === 0) return { ok: true };
          const details = detailLine(r.out);
          return { ok: false, error: causeOf(r.out) ?? `Could not install the dependencies of ${repo}.`, output: r.out, ...(details ? { details } : {}) };
        });
      done.set(dir, p);
      // A failed install may work on the next run, so only a good one is kept.
      void p.then((r) => { if (!r.ok) done.delete(dir); });
      return p;
    },
  };
}
