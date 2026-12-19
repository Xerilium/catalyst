/**
 * The install of a repo's own dependencies before Reactor runs `catalyst` in it, so npx never fetches an unrelated package of the same name.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { causeOf, detailLine } from './errors';
import { trim } from './memory';

/** The most folders whose install is kept. */
const MAX_DIRS = 100;

export type DepsExec = (cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<{ code: number; out: string }>;
/** A folder ready for `catalyst`: the command that runs the copy of the repo. */
export type DepsResult = { ok: true; cmd: (args: string[]) => [string, string[]] } | { ok: false; error: string; details?: string; output: string; /** Set when the folder has no Catalyst of ours: the run must not start, and the owner is told. @req FR:reactor/sweep-driver/status.deps.version */ catalyst?: 'missing' | 'wrong' | 'old' };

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

/** The version of @xerilium/catalyst that the install put in `dir`, or undefined. */
export function installedCatalyst(dir: string): string | undefined {
  try { const v = (JSON.parse(readFileSync(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'), 'utf8')) as { version?: unknown }).version; return typeof v === 'string' ? v : undefined; } catch { return undefined; }
}
/** A stamp of the lock files of `dir`: it changes when an install changes the dependencies. */
export function lockStamp(dir: string): string {
  return LOCKS.map(([f]) => { try { const s = statSync(join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join('|');
}
const SEMVER = /\d+\.\d+\.\d+(?:-[\w.]+)?/;

/**
 * Installs the dependencies of a folder once, unless Catalyst is in its `node_modules` already.
 * Then checks that `catalyst --version` prints the version of the installed @xerilium/catalyst, so another package with a `catalyst` bin never runs.
 * The check stays good for a folder until its lock file changes.
 * A failure names its cause only when the output shows it.
 * @req FR:reactor/sweep-driver/status.deps
 * @req FR:reactor/sweep-driver/status.deps.version
 * @req FR:reactor/sweep-driver/cause
 */
export function createDeps({ exists = existsSync, platform = process.platform, version = installedCatalyst, stamp = lockStamp }: { exists?: (p: string) => boolean; platform?: NodeJS.Platform; /** The installed version of @xerilium/catalyst in a folder. */ version?: (dir: string) => string | undefined; /** Changes when the lock files of a folder change. */ stamp?: (dir: string) => string } = {}) {
  const done = new Map<string, Promise<DepsResult>>();
  const valid = new Map<string, string>();
  return {
    ensure(dir: string, repo: string, exec: DepsExec, env: NodeJS.ProcessEnv, signal?: AbortSignal, need?: string): Promise<DepsResult> {
      const bin = localBin(dir, platform);
      const pm = installOf(dir, exists)[0];
      // After the install, a missing copy is a plain cause, not a retry. @req FR:reactor/sweep-driver/cause
      const ok: DepsResult = { ok: true, cmd: (args) => catalystCmd(pm, args) };
      const ready = async (): Promise<DepsResult> => {
        const have = version(dir);
        if (!exists(bin) || !have) return { ok: false, error: notInstalled(repo), output: '', catalyst: 'missing' };
        const at = `${stamp(dir)}|${need ?? ''}`;
        if (valid.get(dir) === at) return ok;
        const [vc, va] = catalystCmd(pm, ['--version']);
        const r = await exec(vc, va, { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
        const ran = SEMVER.exec(r.out)?.[0];
        if (r.code === 0 && ran === have) {
          // A command the installed Catalyst does not have fails late, as `too many arguments`; the help lists the commands it has. @req FR:reactor/sweep-driver/status.deps.command
          if (need) {
            const [hc, ha] = catalystCmd(pm, ['--help']);
            const h = await exec(hc, ha, { cwd: dir, env, ...(signal ? { signal } : {}) }).catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }));
            if (!new RegExp(`^\\s+${need}(\\s|$)`, 'm').test(h.out)) return { ok: false, error: `Catalyst ${have} in ${repo} has no ${need} command. Upgrade Catalyst in the repo. Reactor did not run.`, details: `\`${[hc, ...ha].join(' ')}\` lists no ${need} command.`, output: h.out, catalyst: 'old' };
          }
          valid.set(dir, at); trim(valid, MAX_DIRS); return ok;
        }
        const says = r.code === 0 ? `printed ${ran ?? 'no version'}` : `failed: ${detailLine(r.out) ?? 'no output'}`;
        return { ok: false, error: `Catalyst in ${repo} is not the Catalyst package. Reactor did not run.`, details: `Installed @xerilium/catalyst ${have}. \`${[vc, ...va].join(' ')}\` ${says}.`, output: r.out, catalyst: 'wrong' };
      };
      if (exists(join(dir, 'node_modules', '@xerilium', 'catalyst', 'package.json'))) return ready();
      const hit = done.get(dir);
      if (hit) return hit;
      const [cmd, args] = installOf(dir, exists);
      const p = exec(cmd, args, { cwd: dir, env, ...(signal ? { signal } : {}) })
        .catch((e: unknown) => ({ code: 1, out: e instanceof Error ? e.message : String(e) }))
        .then((r): Promise<DepsResult> | DepsResult => {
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
