import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dropBranch, startRef } from '../src/host/driver/worktree';

const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-branch-'));
  const git = async (_c: string, a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const run = (...a: string[]) => git('git', ['-C', dir, ...a]);
  return { dir, git, run, has: async (b: string) => (await run('branch', '--list', b)).includes(b) };
};

// @req FR:reactor/sweep-driver/run.worktree.safe.unique
describe('a branch of Reactor is deleted only when its commits are elsewhere', () => {
  const setup = async () => {
    const r = repo();
    await r.run('init', '-q', '-b', 'main');
    await r.run('commit', '-q', '--allow-empty', '-m', 'a');
    await r.run('branch', 'reactor/run-1');
    await r.run('update-ref', startRef('reactor/run-1'), 'reactor/run-1');
    return r;
  };
  it('deletes a branch with no commit of its own', async () => {
    const r = await setup();
    expect(await dropBranch(r.git, r.dir, 'reactor/run-1')).toBe(true);
    expect(await r.has('reactor/run-1')).toBe(false);
  });
  it('keeps a branch with a commit found nowhere else', async () => {
    const r = await setup();
    await r.run('switch', '-q', 'reactor/run-1');
    await r.run('commit', '-q', '--allow-empty', '-m', 'only here');
    await r.run('switch', '-q', 'main');
    expect(await dropBranch(r.git, r.dir, 'reactor/run-1')).toBe(false);
    expect(await r.has('reactor/run-1')).toBe(true);
    // Once the commit is elsewhere, it goes.
    await r.run('branch', 'saved', 'reactor/run-1');
    expect(await dropBranch(r.git, r.dir, 'reactor/run-1')).toBe(true);
  });
});
