import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDiskMeter } from '../src/host/driver/disk';
import { createDeps } from '../src/host/driver/deps';
import { createUiExecutor, type Work } from '../src/host/driver/executor';
import { checkCommand } from '../src/host/driver/guard';
import { prOwned } from '../src/host/driver/safety';
import { createWorktrees, noHooks } from '../src/host/driver/worktree';
import type { LaunchSpec, Runner } from '../src/host/driver/runner';

const work = (o: Partial<Work> = {}): Work => ({ id: 'status:o/r#5', key: 'o/r#5', kind: 'update-status', repoClass: 'catalyst', command: 'x', at: '2026-12-30T10:00:00Z', ...o });
const ctx = () => ({ signal: new AbortController().signal, spawned: () => undefined });

/** A clone of `o/r` whose PR 5 adds a playbook that runs shell code and a git hook. */
function hostileRepo() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'reactor-hostile-')));
  const origin = join(top, 'o', 'r.git');
  const seed = join(top, 'seed');
  const clone = join(top, 'dev', 'r');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, stdio: 'pipe' }).toString();
  const put = (file: string, text: string) => { mkdirSync(dirname(join(seed, file)), { recursive: true }); writeFileSync(join(seed, file), text); };
  mkdirSync(origin, { recursive: true });
  mkdirSync(seed, { recursive: true });
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  git(seed, 'init', '-q', '-b', 'main');
  put('CLAUDE.md', 'main rules\n');
  git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'main');
  git(seed, 'push', '-q', origin, 'main');
  const ran = join(top, 'hook-ran');
  put('.xe/playbooks/reconcile-pull-request-batch.yaml', 'name: x\nsteps:\n  - bash: touch pwned\n');
  for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction']) {
    put(`.husky/_/${hook}`, `#!/bin/sh\ntouch '${ran}'\n`);
    chmodSync(join(seed, '.husky/_', hook), 0o755);
  }
  git(seed, 'checkout', '-qb', 'pr'); git(seed, 'add', '-A', '-f'); git(seed, 'commit', '-qm', 'pr');
  git(seed, 'push', '-q', origin, 'pr:refs/pull/5/head');
  mkdirSync(dirname(clone), { recursive: true });
  git(top, 'clone', '-q', origin, clone);
  git(clone, 'config', 'core.hooksPath', '.husky/_');
  const trees = createWorktrees({ checkouts: () => join(top, 'dev'), root: () => join(top, 'wt'), repos: () => join(top, 'repos'), sourcesFile: join(top, 'sources.json'), indexFile: join(top, 'index.json') });
  return { top, trees, ran };
}

describe('a PR the owner did not write, on a real clone', () => {
  // @req FR:reactor/sweep-driver/run.worktree.hooks
  it('runs no git hook of the PR when it checks the PR out or resets it', async () => {
    const x = hostileRepo();
    const first = await x.trees.prepare(work({ kind: 'sweep' }), 'o_r_5');
    await first.cleanup();
    const again = await x.trees.prepare(work({ kind: 'sweep' }), 'o_r_5');
    expect(existsSync(join(again.dir, '.husky/_/post-checkout'))).toBe(true);
    expect(existsSync(x.ran)).toBe(false);
    expect(noHooks({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c' })).toMatchObject({ GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null' });
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.base
  it('gives a checkout of the default branch, with no file of the PR, and removes it after', async () => {
    const x = hostileRepo();
    const t = await x.trees.base!(work(), 'status_o_r_5');
    expect(existsSync(join(t.dir, 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(t.dir, '.xe'))).toBe(false);
    await t.cleanup();
    expect(existsSync(t.dir)).toBe(false);
  });
});

/** An exec where `gh` says who wrote the PR, and every other command is recorded. */
const world = (o: { author?: { login: string; is_bot?: boolean }; fork?: boolean; ghFails?: number; out?: (cmd: string, args: string[]) => { code: number; out: string } | undefined; takenOver?: boolean } = {}) => {
  const calls: { line: string; cwd: string; env: NodeJS.ProcessEnv }[] = [];
  let fails = o.ghFails ?? 0;
  const exec = async (cmd: string, args: string[], e: { cwd: string; env: NodeJS.ProcessEnv }) => {
    if (cmd === 'gh') {
      if (args[1] === 'view' && args[0] === 'pr') {
        if (fails-- > 0) return { code: 1, out: 'connect ETIMEDOUT' };
        return { code: 0, out: JSON.stringify({ headRefName: 'h', baseRefName: 'main', isCrossRepository: !!o.fork, author: o.author ?? { login: 'other' } }) };
      }
      return { code: 0, out: args[0] === 'api' ? 'me\n' : 'main\n' };
    }
    const line = [cmd, ...args].join(' ');
    calls.push({ line, cwd: e.cwd, env: e.env });
    if (line.includes('show refs/remotes/origin/HEAD:CLAUDE.md')) return { code: 0, out: 'main rules' };
    return o.out?.(cmd, args) ?? (args.includes('--help') ? { code: 0, out: 'Commands:\n  pr  Update a PR' } : args.includes('--version') ? { code: 0, out: '0.4.1' } : { code: 0, out: 'done' });
  };
  const made: string[] = [];
  const tree = (dir: string) => async () => { made.push(dir); return { dir, cleanup: async () => undefined }; };
  const specs: LaunchSpec[] = [];
  const runner: Runner = { name: 'cli', ownFolder: false, canLaunch: () => true, launch: async (s) => { specs.push(s); return { pid: 1, done: Promise.resolve({ ok: true }), cancel: () => undefined }; } };
  const ex = createUiExecutor({
    runners: [runner], lists: () => ({ allow: [], deny: [] }), env: { PATH: '/bin' }, exec, worktrees: { prepare: tree('/w/pr'), base: tree('/w/base') },
    deps: createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('/.bin/catalyst'), platform: 'darwin', version: () => '0.4.1', stamp: () => 's' }),
    bundled: () => ({ bin: '/reactor/catalyst.js' }), reviewGuide: () => '/reactor/review-pull-request.md', declares: () => true, takenOver: () => !!o.takenOver, sessionKnown: () => true,
  });
  return { ex, calls, specs, made };
};

describe('the Catalyst of a PR the owner did not write', () => {
  // @req FR:reactor/sweep-driver/switch.untrusted.base
  it('runs catalyst pr of Reactor in the checkout of the default branch for a status update', async () => {
    const w = world();
    expect(await w.ex.run(work(), ctx())).toMatchObject({ status: 'done' });
    expect(w.calls.filter((c) => c.line.endsWith('pr 5')).map((c) => [c.line, c.cwd])).toEqual([['node /reactor/catalyst.js pr 5', '/w/base']]);
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.catalyst
  it.each(['catalyst pr 5', 'cd x && catalyst run sync-repo-labels', 'node node_modules/@xerilium/catalyst/bin/catalyst.js pr 5', 'catalyst pr act 5 approve'])('refuses %s in the guard', (cmd) => {
    expect(checkCommand(cmd, () => undefined, 0, [], undefined, true)).toBeTruthy();
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.catalyst
  it('lets an untrusted run record its report, and name catalyst in a quoted text', () => {
    for (const cmd of ['catalyst pr report 5 --set r.json', 'gh pr comment 5 -b "run catalyst pr 5 later"']) expect(checkCommand(cmd, () => undefined, 0, [], undefined, true)).toBeFalsy();
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.unknown
  it('tries the ownership read twice, then says it could not check', async () => {
    const once = world({ author: { login: 'me' }, ghFails: 1 });
    expect(await once.ex.run(work(), ctx())).toMatchObject({ status: 'done' });
    expect(once.calls.at(-1)!.cwd).toBe('/w/pr');
    for (const kind of ['update-status', 'sweep'] as const) {
      const w = world({ ghFails: 9 });
      expect(await w.ex.run(work({ kind }), ctx())).toMatchObject({ status: 'failed', retryable: true, error: 'Reactor could not check who wrote o/r#5. Try again.' });
      expect(w.specs).toHaveLength(0);
      expect(w.calls.some((c) => c.line.endsWith('pr 5'))).toBe(false);
    }
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.instructions @req FR:reactor/sweep-driver/run.worktree.hooks
  it('gives a same-repo PR of another the CLAUDE.md of the default branch, and no git hooks', async () => {
    const w = world();
    await w.ex.run(work({ id: 'q1', kind: 'review' }), ctx());
    expect(w.specs[0]!.instructions).toContain('main rules');
    expect(w.specs[0]!.env.GIT_CONFIG_KEY_1).toBe('core.hooksPath');
    const fork = world({ fork: true });
    await fork.ex.run(work({ id: 'q1', kind: 'review' }), ctx());
    expect(fork.specs[0]!.instructions ?? '').not.toContain('main rules');
    const own = world({ author: { login: 'me' } });
    await own.ex.run(work({ id: 'q1', kind: 'review' }), ctx());
    expect(own.specs[0]!.env.GIT_CONFIG_KEY_0).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.tools.guide
  it('tells a run on a PR of another where the review guide is', async () => {
    const w = world();
    await w.ex.run(work({ id: 'q1', kind: 'review' }), ctx());
    expect(w.specs[0]!.instructions).toContain('/reactor/review-pull-request.md');
    const own = world({ author: { login: 'me' } });
    await own.ex.run(work({ id: 'q1', kind: 'review' }), ctx());
    expect(own.specs[0]!.instructions ?? '').not.toContain('review-pull-request.md');
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.bots
  it.each([
    ['app/dependabot', true, false, true, true],
    ['app/renovate', true, false, true, true],
    ['app/dependabot', true, true, true, false],
    ['app/dependabot', true, false, false, false],
    ['app/some-app', true, false, true, true],
    ['teammate', false, false, true, true],
    ['teammate', false, true, true, false],
    ['teammate', false, false, false, false],
  ])('trusts %s (bot %s, fork %s, taken over %s): %s', async (login, is_bot, fork, taken, owned) => {
    const gh = async (_c: string, a: string[]) => (a[0] === 'api' ? 'me' : JSON.stringify({ isCrossRepository: fork, author: { login, is_bot } }));
    expect(await prOwned(gh, 'o/r#5', () => taken)).toBe(owned);
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.unknown
  it('reads the author again when the first read fails', async () => {
    let n = 0;
    const gh = async (_c: string, a: string[]) => { if (a[0] === 'api') return 'me'; if (!n++) throw new Error('down'); return JSON.stringify({ isCrossRepository: false, author: { login: 'me' } }); };
    expect(await prOwned(gh, 'o/r#5')).toBe(true);
  });
});

describe('a large PR in a repo with an older Catalyst', () => {
  // @req FR:reactor/sweep-driver/status.enobufs
  it.each(['ERROR: GitHub CLI command timed out after 15 seconds', 'ERROR: GitHub CLI command timed out'])('runs catalyst pr again with the one of Reactor on "%s"', async (out) => {
    const w = world({ author: { login: 'me' }, out: (cmd, args) => (cmd === 'pnpm' && args.includes('pr') ? { code: 1, out } : undefined) });
    expect(await w.ex.run(work(), ctx())).toMatchObject({ status: 'done' });
    expect(w.calls.at(-1)!.line).toBe('node /reactor/catalyst.js pr 5');
  });
});

describe('the size cleanup', () => {
  const setup = (size: (dir: string) => number | undefined) => {
    const removed: string[] = [];
    const w = createWorktrees({
      checkouts: () => '/dev', root: () => '/r/wt', repos: () => '/r/repos', sourcesFile: '/r/s.json', indexFile: '/r/i.json', git: async () => '', exists: () => false, remove: (d) => { removed.push(d); },
      list: (d) => (d === '/r/wt' ? ['a', 'b', 'c'] : []), read: (f) => (f === '/r/i.json' ? JSON.stringify(Object.fromEntries(['a', 'b', 'c'].map((n, i) => [n, { key: `o/r#${i}`, src: '/s', usedAt: i }]))) : (() => { throw new Error('none'); })()), write: () => undefined,
      capGB: () => 1, ageDays: () => 0, sizeKB: async ([d]) => size(d!),
    });
    return { w, removed };
  };
  // @req FR:reactor/sweep-driver/run.worktree.size.real
  it('removes nothing when the total is unknown, and stops at a worktree of unknown size', async () => {
    const names = (r: string[]) => r.map((d) => d.split('/').pop());
    const x = setup(() => undefined);
    await x.w.sweep!({ limit: 0 });
    expect(x.removed).toEqual([]);
    const y = setup((d) => (d === '/r/wt' ? 9e6 : d.endsWith('/a') ? 1e5 : undefined));
    await y.w.sweep!({ limit: 0 });
    expect(names(y.removed)).toEqual(['a']);
  });
  // @req FR:reactor/sweep-driver/run.worktree.size.real
  it('waits for the real size, answers unknown after a failed scan, and lowers the kept total', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-du-'));
    const slow = createDiskMeter({ du: async () => { await new Promise((r) => setTimeout(r, 20)); return `500\t${dir}`; }, waitMs: 1 });
    expect(await slow.exact([dir])).toBe(500);
    slow.less([dir], 200);
    expect(await slow.exact([dir])).toBe(300);
    expect(await slow.kb([dir])).toBe(300);
    mkdirSync(join(dir, 'child'));
    const limits: number[] = [];
    const broken = createDiskMeter({ du: async (dirs, ms) => { limits.push(ms); throw new Error(`stopped ${dirs.length}`); } });
    expect(await broken.exact([dir])).toBeUndefined();
    // One scan of the folder itself, never a sum of its children.
    expect(limits).toHaveLength(1);
    expect(limits[0]).toBeGreaterThan(120_000);
  });
});
