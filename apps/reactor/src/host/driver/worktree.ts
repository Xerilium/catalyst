/**
 * One ephemeral git worktree for each run, on a branch of its own, under a fixed root. A run never works in the owner's checkout,
 * and Reactor removes only the worktrees and branches it made.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';
import { execTool } from '../proc';
import type { Work } from './executor';
import type { Workspace } from './types';

export interface Worktree { dir: string; cleanup(): Promise<void> }
export interface Worktrees {
  prepare(w: Work, runId: string): Promise<Worktree>;
  /** Removes each worktree under the root and each run-local branch that no run of this process uses. Answers the counts. @req FR:reactor/sweep-driver/run.worktree.orphan */
  sweep?(): Promise<{ worktrees: number; branches: number }>;
  /** The worktrees, the run-local branches, and the disk use. @req FR:reactor/sweep-driver/view.workspace */
  stats?(): Promise<Workspace>;
}

const run = (cmd: string, args: string[]): Promise<string> => execTool(cmd, args, { timeout: 5 * 60_000 }).then((r) => { if (r.code !== 0) throw new Error(r.err.trim() || `${cmd} failed`); return r.out; });

/** A safe owner or repo name: letters, digits, `.`, `_`, and `-`, and never `.` or `..`. */
export const isName = (s: string): boolean => /^[A-Za-z0-9._-]+$/.test(s) && s !== '.' && s !== '..';

/** The `owner/repo` that a remote address names, in lower case, or undefined. */
export function remoteRepo(url: string): string | undefined {
  const m = /[/:]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : undefined;
}

/** The prefix of every branch Reactor makes. @req FR:reactor/sweep-driver/run.worktree */
export const BRANCH_PREFIX = 'reactor/run-';
/** The run-local branch of a run. */
export const branchOf = (runId: string): string => `${BRANCH_PREFIX}${runId.replace(/[^\w.-]/g, '-')}`;

/** The source repo of a worktree, from the `gitdir:` line of its `.git` file, or undefined. @req FR:reactor/sweep-driver/run.worktree.os */
export function sourceOf(gitFile: string, path: Pick<typeof nodePath, 'sep'> = nodePath): string | undefined {
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(gitFile);
  if (!m) return undefined;
  const i = m[1]!.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/');
  return i > 0 ? m[1]!.replace(/\\/g, '/').slice(0, i).split('/').join(path.sep) : undefined;
}

/**
 * A path with the home folder as `~`, so no user name shows.
 * @req FR:reactor/sweep-driver/run.worktree.os
 */
export const tilde = (p: string, home = homedir(), path: Pick<typeof nodePath, 'sep'> = nodePath): string => (p === home || p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);

/** How long one read of the workspace numbers serves. @req FR:reactor/sweep-driver/view.workspace */
export const STATS_MS = 60_000;

export interface WorktreeDeps {
  /** The folder that holds the owner's checkouts, one folder per repo name; empty for none. @req FR:reactor/sweep-driver/run.worktree.checkouts */
  checkouts: () => string;
  /** The fixed worktrees root. */
  root?: () => string;
  /** The root of the cache clones, one `{owner}/{repo}` folder each. */
  repos?: () => string;
  /** The file that lists each source repo a worktree came from, for the orphan sweep. */
  sourcesFile?: string;
  /** Runs git or gh and answers its output; rejects on a failure. */
  git?: (cmd: string, args: string[]) => Promise<string | void>;
  exists?: (p: string) => boolean;
  mkdir?: (d: string) => void;
  remove?: (d: string) => void;
  list?: (d: string) => string[];
  read?: (f: string) => string;
  write?: (f: string, data: unknown) => void;
  /** The disk use of the folders in KB; 0 when it cannot be read. */
  diskKB?: (dirs: string[]) => Promise<number>;
  now?: () => number;
}

const realList = (d: string): string[] => { try { return readdirSync(d); } catch { return []; } };
const realDisk = async (dirs: string[]): Promise<number> => {
  const there = dirs.filter((d) => existsSync(d));
  if (!there.length || process.platform === 'win32') return 0;
  try { return (await run('du', ['-sk', ...there])).split('\n').reduce((a, l) => a + (Number(/^(\d+)/.exec(l)?.[1]) || 0), 0); } catch { return 0; }
};

/**
 * @req FR:reactor/sweep-driver/run.worktree
 * @req FR:reactor/sweep-driver/run.worktree.owner
 * @req FR:reactor/sweep-driver/run.worktree.repo
 * @req FR:reactor/sweep-driver/run.worktree.checkouts
 * @req FR:reactor/sweep-driver/run.worktree.prune
 * @req FR:reactor/sweep-driver/run.worktree.clean
 * @req FR:reactor/sweep-driver/run.worktree.orphan
 * @req FR:reactor/sweep-driver/view.workspace
 */
export function createWorktrees({
  checkouts, root = () => reactorPath('worktrees'), repos = () => reactorPath('repos'), sourcesFile = reactorPath('worktree-sources.json'),
  git = run, exists = existsSync, mkdir = (d: string) => void mkdirSync(d, { recursive: true }), remove = (d: string) => rmSync(d, { recursive: true, force: true }),
  list = realList, read = (f: string) => readFileSync(f, 'utf8'), write = writeAtomic, diskKB = realDisk, now = Date.now,
}: WorktreeDeps): Worktrees {
  // The folders this process uses now; the sweep never touches them.
  const inUse = new Set<string>();
  let cached: { at: number; ws: Workspace } | undefined;
  const sources = (): string[] => { try { const x: unknown = JSON.parse(read(sourcesFile)); return Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []; } catch { return []; } };
  const remember = (src: string) => { const all = sources(); if (!all.includes(src)) { try { write(sourcesFile, [...all, src]); } catch { /* the sweep finds cache clones anyway */ } } };
  const clones = (): string[] => list(repos()).flatMap((o) => list(join(repos(), o)).map((r) => join(repos(), o, r))).filter((d) => exists(join(d, '.git')));
  const known = (): string[] => [...new Set([...sources(), ...clones()])].filter((d) => exists(join(d, '.git')));

  /** The owner's checkout of the repo, only when its `origin` names the repo. */
  const ownerCheckout = async (owner: string, repo: string): Promise<string | undefined> => {
    const base = checkouts();
    const dir = base ? join(base, repo) : '';
    if (!dir || !exists(join(dir, '.git'))) return undefined;
    // A folder of the same name may hold another repo or a fork; only a clone of this repo will do.
    const origin = await git('git', ['-C', dir, 'remote', 'get-url', 'origin']).catch(() => '');
    return remoteRepo(origin || '') === `${owner}/${repo}`.toLowerCase() ? dir : undefined;
  };
  /** The cache clone of the repo, cloned on first use with no file blobs until a worktree needs them. */
  const cacheClone = async (owner: string, repo: string): Promise<string> => {
    const dir = join(repos(), owner, repo);
    if (!exists(join(dir, '.git'))) {
      mkdir(dirname(dir));
      await git('gh', ['repo', 'clone', `${owner}/${repo}`, dir, '--', '--filter=blob:none', '--no-checkout']);
    }
    return dir;
  };
  const branchesOf = async (src: string): Promise<string[]> => String((await git('git', ['-C', src, 'for-each-ref', '--format=%(refname:short)', `refs/heads/${BRANCH_PREFIX}*`]).catch(() => '')) ?? '').split('\n').map((s) => s.trim()).filter((b) => b.startsWith(BRANCH_PREFIX));

  return {
    async prepare(w, id) {
      // A path a live run holds gets a name of its own. @req FR:reactor/sweep-driver/run.worktree.stable
      const runId = inUse.has(id) ? `${id}-${now().toString(36)}` : id;
      const [owner = '', repo = ''] = (w.key.includes('#') ? w.key.slice(0, w.key.indexOf('#')) : w.key).split('/');
      const n = w.key.includes('#') ? w.key.slice(w.key.indexOf('#') + 1) : '';
      const dir = join(root(), runId);
      const branch = branchOf(runId);
      inUse.add(runId);
      const empty = (): Worktree => { mkdir(dir); return { dir, cleanup: async () => { remove(dir); inUse.delete(runId); } }; };
      // A repo sweep gets a worktree of the default branch. @req FR:reactor/sweep-driver/auto.repo
      const whole = !w.key.includes('#');
      if (!isName(owner) || !isName(repo) || (!whole && !/^\d+$/.test(n))) return empty();
      let src: string;
      try { src = (await ownerCheckout(owner, repo)) ?? (await cacheClone(owner, repo)); } catch { return empty(); }
      try {
        mkdir(root());
        // A leftover at the same path goes first, with its branch, so the add finds the path free. @req FR:reactor/sweep-driver/run.worktree.stable
        if (exists(dir)) {
          await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
          remove(dir);
          await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
          await git('git', ['-C', src, 'branch', '-D', branch]).catch(() => undefined);
        }
        // The run-local branch starts at the head of the PR; with no PR head, at the head of the source.
        const fetched = whole ? false : await git('git', ['-C', src, 'fetch', '--quiet', 'origin', `+refs/pull/${n}/head:refs/heads/${branch}`]).then(() => true, () => false);
        if (whole) await git('git', ['-C', src, 'fetch', '--quiet', 'origin']).catch(() => undefined);
        if (whole) await git('git', ['-C', src, 'worktree', 'add', '-b', branch, dir, 'origin/HEAD']).catch(() => git('git', ['-C', src, 'worktree', 'add', '-b', branch, dir]));
        else await git('git', ['-C', src, 'worktree', 'add', ...(fetched ? [dir, branch] : ['-b', branch, dir])]);
        remember(src);
      } catch { return empty(); }
      return {
        dir,
        cleanup: async () => {
          await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
          remove(dir);
          await git('git', ['-C', src, 'branch', '-D', branch]).catch(() => undefined);
          await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
          inUse.delete(runId);
          cached = undefined;
        },
      };
    },
    async sweep() {
      let worktrees = 0;
      let branches = 0;
      for (const name of list(root())) {
        if (inUse.has(name)) continue;
        const dir = join(root(), name);
        let src: string | undefined;
        try { src = sourceOf(read(join(dir, '.git'))); } catch { src = undefined; }
        if (src) await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
        remove(dir);
        worktrees++;
      }
      const live = new Set([...inUse].map(branchOf));
      for (const src of known()) {
        for (const b of await branchesOf(src)) {
          if (live.has(b)) continue;
          if (await git('git', ['-C', src, 'branch', '-D', b]).then(() => true, () => false)) branches++;
        }
        await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
      }
      cached = undefined;
      return { worktrees, branches };
    },
    async stats() {
      if (cached && now() - cached.at < STATS_MS) return cached.ws;
      let branches = 0;
      for (const src of known()) branches += (await branchesOf(src)).length;
      const kb = await diskKB([root(), repos()]);
      const ws: Workspace = { root: tilde(root()), worktrees: list(root()).length, branches, diskMB: Math.round(kb / 1024) };
      cached = { at: now(), ws };
      return ws;
    },
  };
}
