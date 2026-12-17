/**
 * One working folder for each run. A run never works in the owner's checkout.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { reactorPath } from '../userdir';
import type { Work } from './executor';

export interface Worktree { dir: string; cleanup(): Promise<void> }
export interface Worktrees { prepare(w: Work, runId: string): Promise<Worktree> }

const run = (cmd: string, args: string[]): Promise<string> => new Promise((ok, no) => { execFile(cmd, args, { timeout: 60_000, windowsHide: true }, (e, out) => (e ? no(e) : ok(String(out)))); });

/** A safe owner or repo name: letters, digits, `.`, `_`, and `-`, and never `.` or `..`. */
export const isName = (s: string): boolean => /^[A-Za-z0-9._-]+$/.test(s) && s !== '.' && s !== '..';

/** The `owner/repo` that a remote address names, in lower case, or undefined. */
export function remoteRepo(url: string): string | undefined {
  const m = /[/:]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : undefined;
}

/**
 * A new git worktree of the owner's checkout when it is a clone of the PR's repo, else an empty folder the run clones into. The checkout's own files stay as they are.
 * @req FR:reactor/sweep-driver/run.worktree
 * @req FR:reactor/sweep-driver/run.worktree.owner
 * @req FR:reactor/sweep-driver/run.worktree.repo
 * @req FR:reactor/sweep-driver/run.worktree.root
 * @req FR:reactor/sweep-driver/run.worktree.prune
 */
export function createWorktrees({ checkouts, root = () => reactorPath('worktrees'), git = run, exists = existsSync, mkdir = (d: string) => void mkdirSync(d, { recursive: true }), remove = (d: string) => rmSync(d, { recursive: true, force: true }) }: {
  /** The folder that holds the checkouts, one folder per repo name; empty for none. */
  checkouts: () => string;
  root?: () => string;
  /** Runs git and answers its output. */
  git?: (cmd: string, args: string[]) => Promise<string | void>;
  exists?: (p: string) => boolean;
  mkdir?: (d: string) => void;
  remove?: (d: string) => void;
}): Worktrees {
  return {
    async prepare(w, runId) {
      const [owner = '', repo = ''] = w.key.slice(0, w.key.indexOf('#')).split('/');
      const dir = join(root(), runId);
      const base = checkouts();
      const checkout = base && isName(owner) && isName(repo) ? join(base, repo) : '';
      if (checkout && exists(join(checkout, '.git'))) {
        try {
          // A folder of the same name may hold another repo or a fork; only a clone of this repo will do.
          const origin = await git('git', ['-C', checkout, 'remote', 'get-url', 'origin']);
          if (remoteRepo(origin || '') === `${owner}/${repo}`.toLowerCase()) {
            mkdir(root());
            await git('git', ['-C', checkout, 'worktree', 'add', '--detach', dir]);
            return {
              dir,
              cleanup: async () => {
                await git('git', ['-C', checkout, 'worktree', 'remove', '--force', dir]).catch(() => remove(dir));
                await git('git', ['-C', checkout, 'worktree', 'prune']).catch(() => undefined);
              },
            };
          }
        } catch { /* fall back to an empty folder */ }
      }
      mkdir(dir);
      return { dir, cleanup: async () => remove(dir) };
    },
  };
}
