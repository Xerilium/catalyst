/**
 * One git worktree for each PR and action kind, on a branch of its own, under a fixed root. A run never works in the owner's checkout,
 * and Reactor removes only the worktrees and branches it made. A worktree stays after a run and the next run reuses it; it goes when its PR is gone, when it is an orphan, or when the folder is over its size, and never with work in it that is not saved.
 */
import { statfs } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../actions';
import { reactorPath } from '../userdir';
import { execTool } from '../proc';
import { causeOf, detailLine, redact } from './errors';
import { createDiskMeter } from './disk';
import type { Work } from './executor';
import type { Workspace } from './types';
import { STATS_MS } from '../limits';
import { WORKTREE_CALL_MS } from '../limits';
export { STATS_MS };

export interface Worktree { dir: string; cleanup(): Promise<void> }
export interface Worktrees {
  prepare(w: Work, runId: string): Promise<Worktree>;
  /** A checkout of the default branch of the repo of the work, with no file of the PR; its cleanup removes it. @req FR:reactor/sweep-driver/switch.untrusted.base */
  base?(w: Work, runId: string): Promise<Worktree>;
  /** Removes the worktrees of PRs that are gone, the orphans, and the least recently used past the size cap, and each run-local branch that no worktree holds. It skips a worktree with unsaved work. Answers the counts. @req FR:reactor/sweep-driver/run.worktree.orphan */
  sweep?(o?: { limit?: number }): Promise<{ worktrees: number; branches: number; kept?: number }>;
  /** The worktrees, the run-local branches, and the disk use. @req FR:reactor/sweep-driver/view.workspace */
  stats?(): Promise<Workspace>;
  /** True when the repo has a copy here: the owner's checkout or the cache clone. @req FR:reactor/followups/repo.checkout */
  hasRepo?(repo: string): Promise<boolean>;
  /** Clones the repo into the cache folder with the sign-in of the owner; the plain cause when it fails. @req FR:reactor/followups/repo.clone */
  /** Marks a folder as in use by a run an earlier host left, so no run starts in it and the sweep leaves it; the release gives it back. @req FR:reactor/sweep-driver/run.worktree.lock */
  hold?(dir: string): () => void;
  cloneRepo?(repo: string): Promise<{ ok: true } | { ok: false; error: string }>;
}

/** The environment with git hooks off: a relative `core.hooksPath` reads hooks from the checked-out branch. @req FR:reactor/sweep-driver/run.worktree.hooks */
export function noHooks(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  return { ...env, GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: 'core.hooksPath', [`GIT_CONFIG_VALUE_${n}`]: '/dev/null' };
}

const run = (cmd: string, args: string[]): Promise<string> => execTool(cmd, args, { timeout: WORKTREE_CALL_MS, env: noHooks() }).then((r) => { if (r.code !== 0) throw new Error(r.err.trim() || `${cmd} failed`); return r.out; });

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

/** The ref that records where a run-local branch started, so a branch with no new commit can go. */
export const startRef = (branch: string): string => `refs/reactor/start/${branch}`;

/**
 * Deletes a branch only when every commit on it is reachable from another ref. False when it stays.
 * @req FR:reactor/sweep-driver/run.worktree.safe.unique
 */
export async function dropBranch(git: (cmd: string, args: string[]) => Promise<unknown>, src: string, branch: string): Promise<boolean> {
  const only = await git('git', ['-C', src, 'rev-list', '--count', `refs/heads/${branch}`, '--not', `--exclude=refs/heads/${branch}`, '--all']).then((x) => String(x ?? '').trim(), () => undefined);
  if (only !== '0') return false;
  if (!(await git('git', ['-C', src, 'branch', '-D', branch]).then(() => true, () => false))) return false;
  await git('git', ['-C', src, 'update-ref', '-d', startRef(branch)]).catch(() => undefined);
  return true;
}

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

/** The most worktrees one cleanup pass tries to remove. */
export const SWEEP_LIMIT = 20;
/** The folder name of a PR's one worktree: `owner_repo_n`. @req FR:reactor/sweep-driver/run.worktree.one */
export const folderOf = (key: string): string => key.replace(/[^\w-]/g, '_');

/** A tree of more folders than this is counted, not sized: one recursive size of it takes minutes. @req FR:reactor/sweep-driver/monitor.storage.shallow */
export const SHALLOW_AT = 300;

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
  /** The measured size for the size cleanup; undefined when unknown. @req FR:reactor/sweep-driver/run.worktree.size.real */
  sizeKB?: (dirs: string[]) => Promise<number | undefined>;
  freedKB?: (dirs: string[], kb: number) => void;
  /** The used and total size of the volume that holds a folder, in MB; none when it cannot be read. @req FR:reactor/sweep-driver/monitor.volume */
  volume?: (dir: string) => Promise<{ usedMB: number; totalMB: number } | undefined>;
  now?: () => number;
  /** The most the worktrees may use, in GB. @req FR:reactor/sweep-driver/run.worktree.size */
  capGB?: () => number;
  /** Days of no run after which a PR's worktree goes; from `queue.agent.worktreeDays`, 7 by default. @req FR:reactor/sweep-driver/run.worktree.age */
  ageDays?: () => number;
  /** The keys (`owner/repo#number`, lower case) of the open PRs of the board; undefined while the board is not read. @req FR:reactor/sweep-driver/run.worktree.merged */
  open?: () => Set<string> | undefined;
  /** Tells History that a worktree stays or a run takes a new one, and why. @req FR:reactor/sweep-driver/run.worktree.safe */
  notify?: (key: string, what: string, cause: string) => void;
  /** Logs a checkout that failed. @req FR:reactor/sweep-driver/run.worktree.checkout */
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** The file that lists each worktree: its PR, source repo, and last use. */
  indexFile?: string;
}

const realList = (d: string): string[] => { try { return readdirSync(d); } catch { return []; } };
/** The used and total size of a volume from its blocks, in decimal MB. @req FR:reactor/sweep-driver/monitor.volume.decimal */
export const volumeOf = (blocks: number, bsize: number, bavail: number): { usedMB: number; totalMB: number } | undefined => {
  const total = (blocks * bsize) / 1e6;
  return total > 0 ? { usedMB: Math.round(total - (bavail * bsize) / 1e6), totalMB: Math.round(total) } : undefined;
};
/** The volume of a folder: the first folder up the path that exists. */
const realVolume = async (dir: string): Promise<{ usedMB: number; totalMB: number } | undefined> => {
  let at = dir;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  try {
    const s = await statfs(at);
    return volumeOf(s.blocks, s.bsize, s.bavail);
  } catch { return undefined; }
};

/** The one meter of the host: one `du` at a time, a hard time limit, and a value kept ten minutes. @req FR:reactor/sweep-driver/monitor.storage.scan */
export const diskHooks: { log?: (event: string, fields: Record<string, unknown>) => void } = {};
export const diskMeter = createDiskMeter({ log: (e, f) => diskHooks.log?.(e, f) });
const realDisk = (dirs: string[]): Promise<number> => diskMeter.kb(dirs);

/** The total of the `du -sk` lines, in KB. */
export const duKB = (out: string): number => out.split('\n').reduce((a, l) => a + (Number(/^(\d+)/.exec(l)?.[1]) || 0), 0);

/**
 * @req FR:reactor/sweep-driver/run.worktree
 * @req FR:reactor/sweep-driver/run.worktree.owner
 * @req FR:reactor/sweep-driver/run.worktree.repo
 * @req FR:reactor/sweep-driver/run.worktree.checkouts
 * @req FR:reactor/sweep-driver/run.worktree.prune
 * @req FR:reactor/sweep-driver/run.worktree.keep
 * @req FR:reactor/sweep-driver/run.worktree.orphan
 * @req FR:reactor/sweep-driver/view.workspace
 */
/** The size limit of the worktrees in GB from the setting `queue.agent.worktreeGB`: a whole number from 1 to 5000, else 20. @req FR:reactor/sweep-driver/monitor.worktrees.fresh */
export const worktreeCapGB = (values: Record<string, string>): number => { const n = Number(values['queue.agent.worktreeGB']); return Number.isInteger(n) && n >= 1 && n <= 5000 ? n : 20; };

export function createWorktrees({
  checkouts, root = () => reactorPath('worktrees'), repos = () => reactorPath('repos'), sourcesFile = reactorPath('worktree-sources.json'),
  git = run, exists = existsSync, mkdir = (d: string) => void mkdirSync(d, { recursive: true }), remove = (d: string) => rmSync(d, { recursive: true, force: true }),
  list = realList, read = (f: string) => readFileSync(f, 'utf8'), write = writeAtomic, diskKB: givenDisk, sizeKB: givenSize, freedKB = (dirs: string[], kb: number) => diskMeter.less(dirs, kb), volume = realVolume, now = Date.now,
  capGB = () => 20, ageDays = () => 7, open = () => undefined, notify = () => undefined, indexFile = reactorPath('worktree-index.json'),
  log = (e, f) => diskHooks.log?.(e, f),
}: WorktreeDeps): Worktrees {
  const diskKB = givenDisk ?? realDisk;
  const sizeKB = givenSize ?? givenDisk ?? ((dirs: string[]) => diskMeter.exact(dirs));
  // The folders this process uses now; the sweep never touches them.
  const inUse = new Set<string>();
  // The worktrees the owner was told about once, so each skip shows in History once.
  const warnedBefore = new Set<string>();
  let cached: { at: number; ws: Workspace } | undefined;
  const sources = (): string[] => { try { const x: unknown = JSON.parse(read(sourcesFile)); return Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []; } catch { return []; } };
  type Entry = { key: string; src: string; usedAt: number; /** The commit the worktree held when its run ended, to tell work that is not saved with no network read. */ head?: string };
  const readIndex = (): Record<string, Entry> => { try { const x: unknown = JSON.parse(read(indexFile)); return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, Entry>) : {}; } catch { return {}; } };
  const touch = (name: string, e: Omit<Entry, 'usedAt'>) => { const all = readIndex(); all[name] = { ...e, usedAt: now(), ...(e.head ? {} : all[name]?.head ? { head: all[name]!.head } : {}) }; try { write(indexFile, all); } catch { /* the sweep takes the folder as unknown */ } };
  const forget = (name: string) => { const all = readIndex(); if (name in all) { delete all[name]; try { write(indexFile, all); } catch { /* the entry is gone next time */ } } };
  /** Why a worktree has work that is not saved, or undefined when it has none. @req FR:reactor/sweep-driver/run.worktree.safe */
  const unsaved = async (dir: string, head?: string): Promise<string | undefined> => {
    let status: string;
    try { status = String((await git('git', ['-C', dir, 'status', '--porcelain'])) ?? ''); } catch { return 'its state cannot be read'; }
    if (status.trim()) return 'it has uncommitted changes';
    // A commit that no remote ref and not the saved head holds is not pushed. This reads only local refs. @req FR:reactor/sweep-driver/run.worktree.sweep
    try {
      const count = Number(String((await git('git', ['-C', dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes', ...(head ? [head] : [])])) ?? '').trim());
      return count === 0 ? undefined : 'it has commits that are not pushed';
    } catch { return 'its state cannot be read'; }
  };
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

  /** Frees a branch name for a new run: a branch with commits found nowhere else is renamed, never lost. */
  const free = async (src: string, b: string): Promise<void> => {
    if (await dropBranch(git, src, b)) return;
    await git('git', ['-C', src, 'branch', '-m', b, `${b.replace(BRANCH_PREFIX, 'reactor/kept-')}-${now().toString(36)}`]).catch(() => undefined);
  };
  const started = (src: string, b: string) => git('git', ['-C', src, 'update-ref', startRef(b), `refs/heads/${b}`]).catch(() => undefined);

  return {
    hold(dir) {
      const name = nodePath.basename(dir);
      inUse.add(name);
      return () => { inUse.delete(name); };
    },
    async hasRepo(repo) {
      const [owner = '', name = ''] = repo.split('/');
      if (!isName(owner) || !isName(name)) return false;
      return !!(await ownerCheckout(owner, name)) || exists(join(repos(), owner, name, '.git'));
    },
    async cloneRepo(repo) {
      const [owner = '', name = ''] = repo.split('/');
      if (!isName(owner) || !isName(name)) return { ok: false, error: `${repo} is not a repo name.` };
      try { await cacheClone(owner, name); return { ok: true }; } catch { return { ok: false, error: `No access to ${repo}` }; }
    },
    // @req FR:reactor/sweep-driver/switch.untrusted.base
    async base(w, id) {
      const [owner = '', repo = ''] = w.key.slice(0, w.key.indexOf('#')).split('/');
      const name = `base-${id}-${now().toString(36)}`;
      const dir = join(root(), name);
      inUse.add(name);
      try {
        if (!isName(owner) || !isName(repo)) throw new Error('The key names no repo.');
        const src = (await ownerCheckout(owner, repo)) ?? (await cacheClone(owner, repo));
        mkdir(root());
        await git('git', ['-C', src, 'fetch', '--quiet', 'origin']);
        const head = async () => String((await git('git', ['-C', src, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')) ?? '').trim();
        let ref = await head();
        if (!ref) { await git('git', ['-C', src, 'remote', 'set-head', 'origin', '--auto']); ref = await head(); }
        if (!/^origin\/[\w./-]+$/.test(ref)) throw new Error('The default branch is unknown.');
        await git('git', ['-C', src, 'worktree', 'add', '--detach', dir, ref]);
        remember(src);
        return {
          dir,
          cleanup: async () => {
            await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
            remove(dir);
            await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
            inUse.delete(name);
          },
        };
      } catch (e) {
        inUse.delete(name);
        const said = e instanceof Error ? e.message : String(e);
        log('worktree.failed', { key: w.key, error: redact(said) });
        throw new Error(`Reactor could not check out the default branch for ${w.key}: ${causeOf(said, `${owner}/${repo}`) ?? detailLine(said) ?? 'git did not say why.'}`);
      }
    },
    async prepare(w, id) {
      const ephemeral = w.kind === 'update-status';
      // A path a live run holds gets a name of its own. @req FR:reactor/sweep-driver/run.worktree.stable
      let runId = inUse.has(id) ? `${id}-${now().toString(36)}` : id;
      // A follow-up has a repo for its key and no PR. @req FR:reactor/followups/repo.checkout
      const hash = w.key.indexOf('#');
      const [owner = '', repo = ''] = (hash < 0 ? w.key : w.key.slice(0, hash)).split('/');
      const n = hash < 0 ? '' : w.key.slice(hash + 1);
      let dir = join(root(), runId);
      let branch = branchOf(runId);
      inUse.add(runId);
      const empty = (): Worktree => { const mine = runId; mkdir(dir); return { dir, cleanup: async () => { remove(dir); inUse.delete(mine); } }; };
      if (!isName(owner) || !isName(repo) || (!w.followup && !/^\d+$/.test(n))) return empty();
      /** A checkout that fails is no empty folder: an agent would work with no code. @req FR:reactor/sweep-driver/run.worktree.checkout */
      const failed = (e: unknown): Error => {
        inUse.delete(runId);
        const said = e instanceof Error ? e.message : String(e);
        const cause = causeOf(said, `${owner}/${repo}`) ?? detailLine(said) ?? 'git did not say why.';
        log('worktree.failed', { key: w.key, error: redact(said) });
        return new Error(`Reactor could not check out ${w.key}: ${cause}`);
      };
      let src: string;
      try { src = (await ownerCheckout(owner, repo)) ?? (await cacheClone(owner, repo)); } catch (e) { throw failed(e); }
      /** A worktree that stays: the next run of the PR reuses it. @req FR:reactor/sweep-driver/run.worktree.keep */
      const headOf = async (d: string): Promise<string | undefined> => { const h = String((await git('git', ['-C', d, 'rev-parse', 'HEAD']).catch(() => '')) ?? '').trim(); return h || undefined; };
      const kept = async (d: string, id2: string): Promise<Worktree> => {
        const entry = async () => { const head = await headOf(d); return { key: w.key.toLowerCase(), src, ...(head ? { head } : {}) }; };
        touch(nodePath.basename(d), await entry());
        return { dir: d, cleanup: async () => { touch(nodePath.basename(d), await entry()); inUse.delete(id2); cached = undefined; } };
      };
      try {
        mkdir(root());
        // A follow-up works in a worktree of its own on a new branch from the default branch; a kept one is reused as it is. @req FR:reactor/followups/repo.checkout @req FR:reactor/followups/repo.worktree
        if (w.followup) {
          if (exists(dir) && exists(join(dir, '.git'))) { remember(src); return await kept(dir, runId); }
          if (exists(dir)) { remove(dir); await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined); }
          await git('git', ['-C', src, 'fetch', '--quiet', 'origin']).catch(() => undefined);
          const start = String((await git('git', ['-C', src, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')) ?? '').trim();
          await free(src, branch);
          await git('git', ['-C', src, 'worktree', 'add', '-b', branch, dir, ...(/^[\w./-]+$/.test(start) ? [start] : [])]);
          await started(src, branch);
          remember(src);
          return await kept(dir, runId);
        }
        if (exists(dir)) {
          if (!ephemeral && exists(join(dir, '.git'))) {
            // The rerun after a resolve run that was not pushed keeps the resolved branch as it is: no fetch, no reset. @req FR:reactor/sweep-driver/prep.resolve.keep
            if (w.resolved) { remember(src); return await kept(dir, runId); }
            // Fetch the PR head into the kept worktree and reset it there, unless it holds work that is not saved. @req FR:reactor/sweep-driver/run.worktree.reuse
            await git('git', ['-C', dir, 'fetch', '--quiet', 'origin', `refs/pull/${n}/head`]);
            const dirty = String((await git('git', ['-C', dir, 'status', '--porcelain']).catch(() => 'unreadable')) ?? '').trim();
            // Work that is not pushed is what lies past the head that Reactor put here last; after a force-push the old head is not in the new one, and it is no unsaved work. @req FR:reactor/sweep-driver/run.worktree.forced
            const mark = `refs/reactor/head-${nodePath.basename(dir)}`;
            const base = await git('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', mark]).then(() => mark, () => 'FETCH_HEAD');
            const ahead = Number(String((await git('git', ['-C', dir, 'rev-list', '--count', `${base}..HEAD`]).catch(() => '1')) ?? '1').trim());
            if (!dirty && ahead === 0) {
              await git('git', ['-C', dir, 'reset', '--hard', '--quiet', 'FETCH_HEAD']); await git('git', ['-C', dir, 'update-ref', mark, 'FETCH_HEAD']).catch(() => undefined);
              remember(src);
              return await kept(dir, runId);
            }
            const why = dirty ? 'it has uncommitted changes' : 'it has commits that are not pushed';
            notify(w.key, `Reactor kept the working folder of ${w.key}: ${why}. This run uses a new one.`, why);
            inUse.delete(runId);
            runId = `${id}-${now().toString(36)}`;
            dir = join(root(), runId);
            branch = branchOf(runId);
            inUse.add(runId);
          } else {
            // A leftover with no worktree in it, or of a status update, goes first, with its branch. @req FR:reactor/sweep-driver/run.worktree.stable
            await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
            remove(dir);
            await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
          }
        }
        // The fetch below moves the branch by force, so commits of an earlier run are saved first.
        await free(src, branch);
        // The run-local branch starts at the head of the PR.
        await git('git', ['-C', src, 'fetch', '--quiet', 'origin', `+refs/pull/${n}/head:refs/heads/${branch}`]);
        await git('git', ['-C', src, 'worktree', 'add', dir, branch]);
        await started(src, branch);
        await git('git', ['-C', dir, 'update-ref', `refs/reactor/head-${nodePath.basename(dir)}`, 'HEAD']).catch(() => undefined);
        remember(src);
      } catch (e) { throw failed(e); }
      // A run that cannot share the PR's worktree works in a short-lived one, removed when the run ends. @req FR:reactor/sweep-driver/run.worktree.one
      if (!ephemeral && runId === id) return kept(dir, runId);
      const mine = runId;
      return {
        dir,
        cleanup: async () => {
          await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
          remove(dir);
          await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
          await dropBranch(git, src, branch);
          inUse.delete(mine);
          cached = undefined;
        },
      };
    },
    async sweep(opts = {}) {
      let worktrees = 0;
      // Each pass does bounded work: the backlog of an old install goes over several passes. @req FR:reactor/sweep-driver/run.worktree.bound
      let budget = opts.limit ?? SWEEP_LIMIT;
      let branches = 0;
      let skipped = 0;
      const index = readIndex();
      const board = open();
      /** Removes one worktree unless it holds work that is not saved. */
      const drop = async (name: string): Promise<boolean> => {
        const dir = join(root(), name);
        let src: string | undefined;
        try { src = sourceOf(read(join(dir, '.git'))); } catch { src = undefined; }
        const key = index[name]?.key;
        const why = src ? await unsaved(dir, index[name]?.head) : undefined;
        if (why) {
          skipped++;
          if (!warnedBefore.has(name)) { warnedBefore.add(name); notify(key ?? name, `Reactor kept the working folder of ${key ?? name}: ${why}.`, why); }
          return false;
        }
        if (src) await git('git', ['-C', src, 'worktree', 'remove', '--force', dir]).catch(() => undefined);
        remove(dir);
        forget(name);
        worktrees++;
        return true;
      };
      const left: string[] = [];
      const idle = ageDays() * 86_400_000;
      for (const name of list(root())) {
        if (inUse.has(name)) continue;
        const e = index[name];
        const key = e?.key;
        // With no board read yet, nothing is called gone. @req FR:reactor/sweep-driver/run.worktree.merged
        const gone = board !== undefined && (!key || !board.has(key));
        // One worktree belongs to a PR: any other name for it (a run kind, a random suffix) or a folder the index does not know is a leftover. @req FR:reactor/sweep-driver/run.worktree.one
        const leftover = !e || (!!key && !name.startsWith('followup-') && name !== folderOf(key));
        // A PR with no run for the cleanup age goes. @req FR:reactor/sweep-driver/run.worktree.age
        const old = !!e && idle > 0 && now() - e.usedAt > idle;
        if (gone || leftover || old) {
          if (budget <= 0) { left.push(name); continue; }
          budget--;
          if (!(await drop(name))) left.push(name);
        } else left.push(name);
      }
      // Past the size, the least recently used go first. @req FR:reactor/sweep-driver/run.worktree.size
      const cap = capGB() * 1e6;
      // @req FR:reactor/sweep-driver/run.worktree.size.real
      let total = cap > 0 && left.length ? await sizeKB([root()]) : undefined;
      if (total !== undefined && total > cap) {
        for (const name of left.sort((a, b) => (index[a]?.usedAt ?? 0) - (index[b]?.usedAt ?? 0))) {
          if (total <= cap) break;
          if (inUse.has(name)) continue;
          const size = await sizeKB([join(root(), name)]);
          if (size === undefined) break;
          if (await drop(name)) { total -= size; freedKB([root()], size); }
        }
      }
      // A branch that a worktree holds cannot go, so only the branches of removed worktrees do.
      for (const src of known()) {
        await git('git', ['-C', src, 'worktree', 'prune']).catch(() => undefined);
        for (const b of await branchesOf(src)) {
          if (await dropBranch(git, src, b)) branches++;
        }
      }
      cached = undefined;
      return { worktrees, branches, kept: skipped };
    },
    async stats() {
      // The limit is a setting, so it never waits for the cache: a change shows at once. @req FR:reactor/sweep-driver/monitor.worktrees.fresh
      if (cached && now() - cached.at < STATS_MS) return { ...cached.ws, limitGB: capGB() };
      let branches = 0;
      for (const src of known()) branches += (await branchesOf(src)).length;
      // Two folders, each cached, so one scan never repeats the other. @req FR:reactor/sweep-driver/monitor.storage.scan
      const count = list(root()).length;
      const shallow = count > SHALLOW_AT;
      const wkb = shallow ? undefined : await diskKB([root()]);
      const kb = (wkb ?? 0) + await diskKB([repos()]);
      const vol = await volume(root());
      const ws: Workspace = { root: tilde(root()), worktrees: count, branches, diskMB: Math.round((kb * 1024) / 1e6), ...(wkb === undefined ? { shallow: true } : { worktreeMB: Math.round((wkb * 1024) / 1e6) }), limitGB: capGB(), ...(vol ? { volume: vol } : {}) };
      cached = { at: now(), ws };
      return ws;
    },
  };
}
