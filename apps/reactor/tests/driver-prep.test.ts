import { describe, expect, it } from 'vitest';
import { catalystPin, older, prepareBranch, versionOf, type PrepExec } from '../src/host/driver/prep';

const pkg = (v: string) => JSON.stringify({ devDependencies: { '@xerilium/catalyst': v } });

function git(o: { base?: string; rebase?: number; conflicts?: string; push?: number; fetch?: number } = {}) {
  const calls: string[] = [];
  const exec: PrepExec = async (_c, a) => {
    const args = a.slice(2);
    calls.push(args.join(' '));
    if (args[0] === 'fetch') return { code: o.fetch ?? 0, out: '' };
    if (args[0] === 'show') return { code: 0, out: o.base ?? pkg('0.4.1') };
    if (args[0] === 'rebase' && args[1] !== '--abort') return { code: o.rebase ?? 0, out: '' };
    if (args[0] === 'diff') return { code: 0, out: o.conflicts ?? '' };
    if (args[0] === 'push') return { code: o.push ?? 0, out: '' };
    return { code: 0, out: '' };
  };
  return { exec, calls };
}
const input = (g: ReturnType<typeof git>, over: Partial<Parameters<typeof prepareBranch>[0]> = {}) => ({ dir: '/w', base: 'dev', head: 'xe/auth', canPush: false, label: 'FinOps hubs PR 918', exec: g.exec, branchPackage: pkg('0.3.3'), ...over });

describe('PR prep before any AI', () => {
  // @req FR:reactor/sweep-driver/prep
  it('reads versions and compares them', () => {
    expect(versionOf('^0.4.1')).toEqual([0, 4, 1]);
    expect(versionOf('workspace:*')).toBeUndefined();
    expect(catalystPin(pkg('0.3.3'))).toBe('0.3.3');
    expect(older([0, 3, 3], [0, 4, 1])).toBe(true);
    expect(older([0, 4, 1], [0, 4, 1])).toBe(false);
    expect(older([1, 0, 0], [0, 9, 9])).toBe(false);
  });
  // @req FR:reactor/sweep-driver/prep
  it('does nothing when the branch has the same or a newer Catalyst, or no pin', async () => {
    const same = git();
    expect(await prepareBranch(input(same, { branchPackage: pkg('^0.4.1') }))).toEqual({ rebased: false });
    expect(same.calls.some((c) => c.startsWith('rebase'))).toBe(false);
    expect(await prepareBranch(input(git(), { branchPackage: '{}' }))).toEqual({ rebased: false });
  });
  // @req FR:reactor/sweep-driver/prep.order
  // @req FR:reactor/sweep-driver/prep.push
  it('rebases a branch that pins an older Catalyst onto the default branch, and pushes with a lease only when the repo allows it', async () => {
    const local = git();
    expect(await prepareBranch(input(local))).toMatchObject({ rebased: true, pushed: false, note: expect.stringContaining('working folder only') });
    expect(local.calls).toEqual(['fetch --quiet origin dev', 'show origin/dev:package.json', 'rebase origin/dev']);
    const push = git();
    expect(await prepareBranch(input(push, { canPush: true }))).toEqual({ rebased: true, pushed: true });
    expect(push.calls.at(-1)).toBe('push --force-with-lease origin HEAD:xe/auth');
    expect(await prepareBranch(input(git({ push: 1 }), { canPush: true }))).toMatchObject({ rebased: true, pushed: false, note: expect.stringContaining('push of the branch failed') });
  });
  // @req FR:reactor/sweep-driver/prep.resolve.text
  // @req FR:reactor/sweep-driver/prep.conflict
  it('names at most three conflict files in the error, then how many more, and keeps the full list', async () => {
    const g = git({ rebase: 1, conflicts: 'a.ts\nb.ts\nc.ts\nd.ts\ne.ts\n' });
    const r = await prepareBranch(input(g, { canPush: true }));
    expect(r.conflicts).toHaveLength(5);
    expect(r.error).toContain('conflicts in a.ts, b.ts, c.ts, +2 more.');
  });
  // @req FR:reactor/sweep-driver/prep.conflict
  it('aborts a rebase that conflicts, and escalates with the exact file list', async () => {
    const g = git({ rebase: 1, conflicts: 'src/a.ts\npnpm-lock.yaml\n' });
    const r = await prepareBranch(input(g, { canPush: true }));
    expect(r).toEqual({ rebased: false, conflicts: ['src/a.ts', 'pnpm-lock.yaml'], error: 'Reactor could not rebase FinOps hubs PR 918 onto dev: conflicts in src/a.ts, pnpm-lock.yaml. An AI session resolves them.' });
    expect(g.calls.slice(-2)).toEqual(['diff --name-only --diff-filter=U', 'rebase --abort']);
    expect(g.calls.some((c) => c.startsWith('push'))).toBe(false);
  });
});

describe('safety task of a resolve run', () => {
  // @req FR:reactor/sweep-driver/prep.resolve
  it('names the files, asks for a clean rebase, and never lets the session push', async () => {
    const { resolveTask, taskOf } = await import('../src/host/driver/safety');
    const yes = resolveTask(['a.ts', 'b.ts'], true);
    expect(yes).toContain('conflicts in a.ts, b.ts');
    expect(yes).toContain('git rebase origin/<base>');
    expect(yes).not.toContain('--force-with-lease');
    expect(resolveTask(['a.ts'], false)).toContain('Do not push');
    expect(taskOf({ id: 'resolve:o/r#1', key: 'o/r#1', kind: 'assist', repoClass: 'catalyst', at: '', resolve: ['a.ts'], resolvePush: true })).toContain('conflicts in a.ts');
  });
});

describe('Old Catalyst pin on a stacked PR', () => {
  // @req FR:reactor/sweep-driver/prep.oldpin
  it('compares the pin with the default branch, not the base, and reports it without a rebase when the PR is stacked', async () => {
    const g = git({ base: pkg('0.4.1') });
    const r = await prepareBranch({ ...input(g), base: 'claude/other', defaultBranch: 'dev' });
    expect(r).toEqual({ rebased: false, oldPin: '0.3.3' });
    expect(g.calls.some((c) => c.startsWith('show origin/dev:'))).toBe(true);
    expect(g.calls.some((c) => c.startsWith('rebase'))).toBe(false);
  });
});
