import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, RunContext, SweepExecutor, Work } from '../src/host/driver/executor';
import { stableFolder } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler } from '../src/host/driver/sampler';
import { buildPrompt } from '../src/host/driver/safety';
import { createWorktrees } from '../src/host/driver/worktree';
import { createFollowups } from '../src/host/followups';

const line = (o: Record<string, unknown>) => `REACTOR-FOLLOWUP: ${JSON.stringify(o)}`;
const web = { repo: 'acme/web', kind: 'pr', title: 'Fix the cache', brief: 'The cache never expires.' };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i++) await tick(); };

const clock: Clock = { now: () => Date.UTC(2026, 11, 23, 10), every: () => () => undefined, after: () => () => undefined };

/** A driver with a fake executor and a real suggested task store: no agent, no git, no GitHub. */
function rig(values: Record<string, string> = {}, maxSessions = '5') {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-fud-'));
  const all = { 'queue.agent.auto': 'true', 'queue.agent.maxSessions': maxSessions, ...values };
  let n = 0;
  const started: { work: Work; finish: (o: Outcome) => void }[] = [];
  const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (work, ctx: RunContext) => new Promise<Outcome>((ok) => { started.push({ work, finish: ok }); ctx.spawned({ backend: 'cli', pid: 100 + started.length }); }) };
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 23, 10, 0, n++)), id: () => `q${n}` });
  const governor = createGovernor({ limits: () => parseLimits(all) });
  const sampler: Sampler = { machine: async () => ({ cpu: 10, mem: 10 }), tree: async (pids) => new Map(pids.map((p) => [p, { cpu: 5, memMB: 100, servers: 0 }])) };
  const history: unknown[] = [];
  const fu = createFollowups({ file: join(dir, 'followups.json'), values: () => all, repos: () => ['acme/web', 'acme/api'], catalystRepo: () => 'xerilium/catalyst', autoOn: () => true, history: (e) => history.push(e), post: async () => undefined, changed: () => { void driver.tick(); } });
  const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => all, clock, file: join(dir, 'driver.json'), followups: fu, notices: () => fu.notices() });
  return { dir, driver, fu, started, registry, dispatcher, history };
}

describe('suggested tasks through the driver', () => {
  /** @req FR:reactor/followups/report.parse */
  it('reads the suggested task lines of a finished review into the list', async () => {
    const r = rig();
    r.driver.start();
    r.dispatcher.dispatch({ key: 'acme/web#640', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick(); await flush();
    expect(r.started).toHaveLength(1);
    r.started[0]!.finish({ status: 'done', report: `Fine.\n${line(web)}` });
    await flush();
    expect(r.fu.list()).toMatchObject([{ title: 'Fix the cache', state: 'waiting', sources: [{ pr: 'acme/web#640' }] }]);
  });
  /** @req FR:reactor/followups/start.session @req FR:reactor/followups/start.monitor @req FR:reactor/followups/start.never */
  it('runs a started suggested task as a fresh session in the target repo, shows it in Monitoring, and marks it done with the link', async () => {
    const r = rig();
    r.driver.start();
    await r.fu.report('acme/web#640', line(web));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id);
    await flush();
    expect(r.started).toHaveLength(1);
    const w = r.started[0]!.work;
    expect(w).toMatchObject({ key: 'acme/web', followup: id, kind: 'assist', runIn: 'local' });
    expect(w.context).toBeUndefined();
    expect(r.registry.active().map((x) => x.key)).toEqual(['acme/web']);
    expect(r.fu.list()[0]!.state).toBe('running');
    r.started[0]!.finish({ status: 'done', report: 'Opened https://github.com/acme/web/pull/650 as a draft.' });
    await flush();
    expect(r.fu.list()[0]).toMatchObject({ state: 'done', url: 'https://github.com/acme/web/pull/650' });
    expect(r.registry.active()).toEqual([]);
    expect(r.dispatcher.list()).toEqual([]);
  });
  /** @req FR:reactor/followups/start.fail */
  it('marks a failed session Failed with the cause, and does not run it again by itself', async () => {
    const r = rig();
    r.driver.start();
    await r.fu.report('acme/web#640', line(web));
    const id = r.fu.list()[0]!.id;
    r.fu.start(id);
    await flush();
    r.started[0]!.finish({ status: 'failed', error: 'claude exited with code 1' });
    await flush();
    expect(r.fu.list()[0]).toMatchObject({ state: 'failed', reason: 'claude exited with code 1' });
    await r.driver.tick(); await flush();
    expect(r.started).toHaveLength(1);
  });
  /** @req FR:reactor/followups/start.cap */
  it('counts a suggested task in the session limit and queues it while the limit holds', async () => {
    const r = rig({}, '1');
    r.driver.start();
    r.dispatcher.dispatch({ key: 'acme/web#640', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick(); await flush();
    await r.fu.report('acme/web#640', line(web));
    r.fu.start(r.fu.list()[0]!.id);
    await flush();
    expect(r.started.map((s) => s.work.key)).toEqual(['acme/web#640']);
    expect(r.fu.list()[0]!.state).toBe('queued');
    r.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.started.map((s) => s.work.key)).toEqual(['acme/web#640', 'acme/web']);
  });
  /** @req FR:reactor/followups/start.cap.order */
  it('starts a queued suggested task after the work of an open PR that waits', async () => {
    const r = rig({}, '1');
    await r.fu.report('acme/web#640', line(web));
    r.fu.start(r.fu.list()[0]!.id);
    r.driver.start();
    r.dispatcher.dispatch({ key: 'acme/web#641', kind: 'review', repoClass: 'catalyst', command: '/c review' });
    await r.driver.tick(); await flush();
    expect(r.started.map((s) => s.work.key)).toEqual(['acme/web#641']);
  });
  /** @req FR:reactor/followups/start.session.nospawn */
  it('lists the lines of a suggested task session as waiting items, and never starts a session for them', async () => {
    const r = rig({ 'queue.followups.auto': 'safe' });
    r.driver.start();
    await r.fu.report('acme/web#640', line(web));
    r.fu.start(r.fu.list()[0]!.id);
    await flush();
    r.started[0]!.finish({ status: 'done', report: `Done.\n${line({ ...web, title: 'Child item' })}` });
    await flush();
    expect(r.fu.list().find((f) => f.title === 'Child item')).toMatchObject({ state: 'waiting', nospawn: true });
    expect(r.started).toHaveLength(1);
  });
});

describe('the prompts and the folder', () => {
  /** @req FR:reactor/followups/report.line */
  it('asks each run for REACTOR-FOLLOWUP lines', () => {
    for (const kind of ['review', 'assist', 'comment', 'sweep'] as const) expect(buildPrompt({ id: 'x', key: 'o/r#1', kind, repoClass: 'other', at: '' })).toContain('REACTOR-FOLLOWUP:');
    expect(buildPrompt({ id: 'x', key: 'o/r#1', kind: 'assist', repoClass: 'other', at: '', resolve: ['a.ts'] })).toContain('REACTOR-FOLLOWUP:');
  });
  /** @req FR:reactor/followups/start.session.guard */
  it('puts the no-merge, no-Ready, and no-label rules in the prompt of a suggested task session', () => {
    const p = buildPrompt({ id: 'followup:abc', key: 'acme/web', kind: 'assist', repoClass: 'other', at: '', task: '/catalyst:fix x', followup: 'abc' });
    expect(p).toMatch(/MUST NOT merge the PR by hand, mark it Ready, or add or remove any label/);
    expect(p).not.toMatch(/force-with-lease/);
  });
  it('gives each suggested task its own folder', () => {
    expect(stableFolder({ id: 'followup:abc', key: 'acme/web', kind: 'assist', repoClass: 'other', at: '', followup: 'abc' })).toBe('followup-abc');
  });
});

describe('the worktree of a suggested task', () => {
  const rigTrees = (own: boolean) => {
    const calls: string[][] = [];
    const exists = new Set<string>();
    const trees = createWorktrees({
      checkouts: () => (own ? '/co' : ''), root: () => '/wt', repos: () => '/cache', sourcesFile: '/src.json', indexFile: '/idx.json',
      git: async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (args.includes('remote') && args.includes('get-url')) return 'git@github.com:acme/api.git';
        if (args.includes('symbolic-ref')) return 'origin/main';
        if (args.includes('worktree') && args.includes('add')) { exists.add(args.at(-2)!.startsWith('/wt') ? args.at(-2)! : args.at(-3)!); }
        return '';
      },
      exists: (p) => exists.has(p) || (own && p === '/co/api/.git'), mkdir: (d) => { exists.add(d); }, remove: () => undefined, list: () => [], read: () => { throw new Error('none'); }, write: () => undefined, diskKB: async () => 0,
    });
    return { trees, calls };
  };
  const work: Work = { id: 'followup:abc', key: 'acme/api', kind: 'assist', repoClass: 'other', at: '', followup: 'abc' };
  /** @req FR:reactor/followups/repo.checkout */
  it('works in a worktree of the owner checkout when origin names the repo, on a new branch from the default branch', async () => {
    const { trees, calls } = rigTrees(true);
    const t = await trees.prepare(work, 'followup-abc');
    expect(t.dir).toBe('/wt/followup-abc');
    expect(calls.some((c) => c.join(' ') === 'git -C /co/api worktree add -b reactor/run-followup-abc /wt/followup-abc origin/main')).toBe(true);
  });
  it('uses the cache clone when there is no owner checkout', async () => {
    const { trees, calls } = rigTrees(false);
    await trees.prepare(work, 'followup-abc');
    expect(calls.some((c) => c[0] === 'gh' && c.includes('acme/api') && c.includes('/cache/acme/api'))).toBe(true);
    expect(calls.some((c) => c.join(' ').startsWith('git -C /cache/acme/api worktree add -b'))).toBe(true);
  });
});

describe('the repo copy of a suggested task', () => {
  const mk = (own: boolean, cloneFails = false) => {
    const calls: string[][] = [];
    const cloned = new Set<string>();
    const trees = createWorktrees({
      checkouts: () => (own ? '/co' : ''), root: () => '/wt', repos: () => '/cache', sourcesFile: '/s.json', indexFile: '/i.json',
      git: async (cmd, args) => { calls.push([cmd, ...args]); if (args.includes('get-url')) return 'https://github.com/acme/api.git'; if (cmd === 'gh') { if (cloneFails) throw new Error('boom'); cloned.add(args[3]!); } return ''; },
      exists: (p) => (own && p === '/co/api/.git') || [...cloned].some((c) => p === `${c}/.git`), mkdir: () => undefined, list: () => [], read: () => '', write: () => undefined, diskKB: async () => 0,
    });
    return { trees, calls };
  };
  /** @req FR:reactor/followups/repo.checkout */
  it('finds the owner checkout by its origin, and a cache clone', async () => {
    expect(await mk(true).trees.hasRepo!('acme/api')).toBe(true);
    expect(await mk(false).trees.hasRepo!('acme/api')).toBe(false);
    const c = mk(false);
    expect(await c.trees.cloneRepo!('acme/api')).toEqual({ ok: true });
    expect(await c.trees.hasRepo!('acme/api')).toBe(true);
    expect(await c.trees.hasRepo!('../x/y')).toBe(false);
  });
  /** @req FR:reactor/followups/repo.clone.fail */
  it('gives the plain cause when the clone fails', async () => {
    expect(await mk(false, true).trees.cloneRepo!('acme/api')).toEqual({ ok: false, error: 'No access to acme/api' });
  });
});
