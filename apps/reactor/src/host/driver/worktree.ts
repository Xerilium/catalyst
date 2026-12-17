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

const run = (cmd: string, args: string[]): Promise<void> => new Promise((ok, no) => { execFile(cmd, args, { timeout: 60_000, windowsHide: true }, (e) => (e ? no(e) : ok())); });

/**
 * A new git worktree of the owner's checkout when there is one, else an empty folder the run clones into. The checkout's own files stay as they are.
 * @req FR:reactor/sweep-driver/run.worktree
 * @req FR:reactor/sweep-driver/run.worktree.owner
 */
export function createWorktrees({ checkouts, root = () => reactorPath('worktrees'), git = run, exists = existsSync, mkdir = (d: string) => void mkdirSync(d, { recursive: true }), remove = (d: string) => rmSync(d, { recursive: true, force: true }) }: {
  /** The folder that holds the checkouts, one folder per repo name. */
  checkouts: () => string;
  root?: () => string;
  git?: (cmd: string, args: string[]) => Promise<void>;
  exists?: (p: string) => boolean;
  mkdir?: (d: string) => void;
  remove?: (d: string) => void;
}): Worktrees {
  return {
    async prepare(w, runId) {
      const repo = w.key.slice(0, w.key.indexOf('#')).split('/')[1] ?? '';
      const dir = join(root(), runId);
      const checkout = repo ? join(checkouts(), repo) : '';
      if (checkout && exists(join(checkout, '.git'))) {
        try {
          mkdir(root());
          await git('git', ['-C', checkout, 'worktree', 'add', '--detach', dir]);
          return { dir, cleanup: async () => { await git('git', ['-C', checkout, 'worktree', 'remove', '--force', dir]).catch(() => remove(dir)); } };
        } catch { /* fall back to an empty folder */ }
      }
      mkdir(dir);
      return { dir, cleanup: async () => remove(dir) };
    },
  };
}
