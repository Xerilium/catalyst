import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { aiActionsOf, createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, RunContext, SweepExecutor, Work } from '../src/host/driver/executor';
import {
  CLOUD_MIN_VERSION, CONTEXT_MARKER, classify, cloudCheck, cloudMax, cloudPrompt, cloudSessions, cloudTimeoutMin, createCloudExecutor, findResult, parseStart, reportOf, runInOf, runLine, type CloudExec,
} from '../src/host/driver/executor-cloud';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createPreflight, invalidLimits } from '../src/host/driver/preflight';
import { createRegistry } from '../src/host/driver/registry';
import type { Run } from '../src/host/driver/types';

const work = (over: Partial<Work> = {}): Work => ({ id: 'q1', key: 'o/r#7', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 7', at: '2026-12-17T10:00:00Z', ...over });
const START_OUT = 'Created cloud session: Review PR 7\nView: https://claude.ai/code/session_01ABC?from=cli&m=0\nResume with: claude --teleport session_01ABC\n';
const AUTH_OK = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' });
const comment = (runId: string) => `${CONTEXT_MARKER}\n🤖 [AI] Reactor context\n## Decisions\n- none\n## Last report\nReviewed the PR. Two nits.\n## Follow-ups\n- fix nits\n${runLine(runId)}`;

/** A scripted `gh` and `claude`. Each call is kept; no real command starts. */
function fakeExec(o: { pr?: { code: number; out: string }; clone?: number; start?: { code: number; out: string }; polls?: string[] } = {}) {
  const calls: { cmd: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv }[] = [];
  const polls = [...(o.polls ?? [])];
  const exec: CloudExec = async (cmd, args, opts) => {
    calls.push({ cmd, args, ...(opts.cwd ? { cwd: opts.cwd } : {}), env: opts.env });
    if (cmd === 'gh' && args[0] === 'pr') return o.pr ?? { code: 0, out: JSON.stringify({ headRefName: 'feat/x', isCrossRepository: false }) };
    if (cmd === 'gh' && args[0] === 'repo') return { code: o.clone ?? 0, out: '' };
    if (cmd === 'claude') return o.start ?? { code: 0, out: START_OUT };
    if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: polls.shift() ?? '' };
    return { code: 1, out: 'unexpected' };
  };
  return { exec, calls };
}

function cloudRig(o: Parameters<typeof fakeExec>[0] & { values?: Record<string, string> } = {}) {
  const fx = fakeExec(o);
  const root = mkdtempSync(join(tmpdir(), 'reactor-cloud-'));
  const dirs: string[] = [];
  let t = 0;
  const values: Record<string, string> = { 'queue.agent.runIn': 'cloud', ...(o.values ?? {}) };
  const ex = createCloudExecutor({
    exec: fx.exec, values: () => values, env: { PATH: '/bin', GH_TOKEN: 'secret' },
    scratch: () => { const d = join(root, `c${dirs.length}`); mkdirSync(d); dirs.push(d); return d; },
    sleep: async (ms) => { t += ms; }, now: () => t,
  });
  const spawned: { backend: string; url?: string }[] = [];
  const ctx = (signal = new AbortController().signal): RunContext => ({ signal, runId: 'run9', spawned: (i) => { spawned.push(i); } });
  return { ex, ...fx, dirs, spawned, ctx, values, time: () => t };
}

describe('cloud settings', () => {
  // @req FR:reactor/sweep-driver/cloud.choose
  // @req FR:reactor/sweep-driver/cloud.capacity
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('reads where runs go, the cloud limit, and the wait, with defaults and ranges', () => {
    expect(runInOf({})).toBe('local');
    expect(runInOf({ 'queue.agent.runIn': 'Cloud' })).toBe('cloud');
    expect(runInOf({ 'queue.agent.runIn': 'mars' })).toBe('local');
    expect(cloudMax({})).toBe(5);
    expect(cloudMax({ 'queue.agent.cloudMax': '12' })).toBe(12);
    expect(cloudMax({ 'queue.agent.cloudMax': '21' })).toBe(5);
    expect(cloudTimeoutMin({})).toBe(60);
    expect(cloudTimeoutMin({ 'queue.agent.cloudTimeoutMin': '4' })).toBe(60);
    expect(invalidLimits({ 'queue.agent.cloudMax': '0', 'queue.agent.cloudTimeoutMin': '300' })).toEqual(['queue.agent.cloudMax', 'queue.agent.cloudTimeoutMin']);
  });
});

describe('cloud prompt and output', () => {
  // @req FR:reactor/sweep-driver/cloud.prompt
  // @req FR:reactor/sweep-driver/context.prompt
  // @req FR:reactor/sweep-driver/cloud.safe
  it('carries the task, the rules, the PR context, and the line of the run', () => {
    const p = cloudPrompt(work({ context: { decisions: ['Keep the API'], threads: ['nit in a.ts'], lastReport: 'Fixed tests.', followups: ['docs'] } }), 'run9', 'feat/x');
    expect(p).toContain('/catalyst:pr-review 7');
    expect(p).toContain('You MUST NOT merge the PR');
    expect(p).toContain('Keep the API');
    expect(p).toContain('nit in a.ts');
    expect(p).toContain('Fixed tests.');
    expect(p).toContain('feat/x');
    expect(p).toContain(CONTEXT_MARKER);
    expect(p).toContain('reactor-run:run9');
  });
  // @req FR:reactor/sweep-driver/cloud.start
  it('reads the session id and link from the output', () => {
    expect(parseStart(START_OUT)).toEqual({ id: 'session_01ABC', url: 'https://claude.ai/code/session_01ABC' });
    expect(parseStart('Error: Unable to create cloud session')).toEqual({});
  });
  // @req FR:reactor/sweep-driver/cloud.fail
  it('names each failure class with its fix', () => {
    expect(classify('Error: Failed to authenticate')).toMatch(/not signed in.*claude auth login/);
    expect(classify('Cloud sessions are disabled by your organization')).toMatch(/off for this account/);
    expect(classify('Branch feat/x is not on GitHub')).toMatch(/Push it/);
    expect(classify('Error: Unable to create cloud session')).toMatch(/Connect GitHub and set up a cloud environment/);
    expect(classify('something odd')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/cloud.track
  it('finds the context comment of the run and its report', () => {
    expect(findResult([comment('run8')], 'run9')).toBeUndefined();
    expect(findResult(['reactor-run:run9'], 'run9')).toBeUndefined();
    const body = findResult([comment('run9')], 'run9')!;
    expect(reportOf(body, 'run9')).toBe('Reviewed the PR. Two nits.');
    expect(reportOf(`${CONTEXT_MARKER}\nDone.\n${runLine('run9')}`, 'run9')).toBe('Done.');
  });
});

describe('cloud check', () => {
  const gh = (code: number) => async () => ({ code, out: '' });
  // @req FR:reactor/sweep-driver/cloud.ready
  it('passes only with a new Claude Code, a Claude account, and the GitHub CLI signed in', async () => {
    expect((await cloudCheck(gh(0), undefined, AUTH_OK)).reason).toMatch(/Install Claude Code/);
    expect((await cloudCheck(gh(0), '2.1.100 (Claude Code)', AUTH_OK)).reason).toContain(CLOUD_MIN_VERSION);
    expect((await cloudCheck(gh(0), '2.1.215 (Claude Code)', JSON.stringify({ loggedIn: true, authMethod: 'api_key' }))).reason).toMatch(/Claude account/);
    expect((await cloudCheck(gh(1), '2.1.215 (Claude Code)', AUTH_OK)).reason).toMatch(/gh auth login/);
    expect(await cloudCheck(gh(0), '2.2.0 (Claude Code)', AUTH_OK)).toEqual({ id: 'cloud', ok: true, reason: '' });
  });
  // @req FR:reactor/sweep-driver/cloud.ready
  it('adds the cloud check to the preflight only while runs go to the cloud', async () => {
    const proc = async (cmd: string, args: string[]) => (cmd === 'gh' ? { code: 1, out: '' } : args[0] === 'auth' ? { code: 0, out: AUTH_OK } : { code: 0, out: '2.1.215 (Claude Code)' });
    const local = await createPreflight({ proc, values: () => ({}) })();
    expect(local.checks.map((c) => c.id)).not.toContain('cloud');
    const cloud = await createPreflight({ proc, values: () => ({ 'queue.agent.runIn': 'cloud' }) })();
    expect(cloud.ok).toBe(false);
    const ai = aiActionsOf(cloud);
    expect(ai).toEqual({ ready: false, reason: 'Sign in to the GitHub CLI (`gh auth login`) to run in the cloud.', fix: 'setup' });
  });
});

describe('cloud executor', () => {
  // @req FR:reactor/sweep-driver/cloud.choose
  it('runs a request in the cloud only when the setting or the request says so', () => {
    const r = cloudRig({ values: { 'queue.agent.runIn': 'local' } });
    expect(r.ex.canRun(work())).toBe(false);
    expect(r.ex.canRun(work({ runIn: 'cloud' }))).toBe(true);
    r.values['queue.agent.runIn'] = 'cloud';
    expect(r.ex.canRun(work())).toBe(true);
    expect(r.ex.canRun(work({ runIn: 'local' }))).toBe(false);
    expect(r.ex.place).toBe('cloud');
  });
  // @req FR:reactor/sweep-driver/cloud.start
  // @req FR:reactor/sweep-driver/cloud.track
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.safe
  it('starts from a shallow clone of the PR branch, deletes the clone, reports the link, and ends with the report', async () => {
    const r = cloudRig({ polls: ['', comment('run8'), comment('run9')] });
    const out = await r.ex.run(work(), r.ctx());
    expect(out).toEqual({ status: 'done', report: 'Reviewed the PR. Two nits.' });
    const clone = r.calls.find((c) => c.args[0] === 'repo')!;
    expect(clone.args).toEqual(['repo', 'clone', 'o/r', r.dirs[0], '--', '--depth', '1', '--branch', 'feat/x', '--single-branch']);
    const start = r.calls.find((c) => c.cmd === 'claude')!;
    expect(start.args[0]).toBe('--cloud');
    expect(start.args[1]).toContain('reactor-run:run9');
    expect(start.cwd).toBe(r.dirs[0]);
    expect(start.env.GH_TOKEN).toBeUndefined();
    expect(existsSync(r.dirs[0]!)).toBe(false);
    expect(r.spawned).toEqual([{ backend: 'cloud', url: 'https://claude.ai/code/session_01ABC' }]);
    // Each read of the PR is read-only.
    expect(r.calls.filter((c) => c.args[0] === 'api').every((c) => !c.args.includes('-X') && !c.args.includes('--method'))).toBe(true);
    expect(r.calls.filter((c) => c.args[0] === 'api')).toHaveLength(3);
  });
  // @req FR:reactor/sweep-driver/cloud.start.fork
  it('refuses a PR from a fork', async () => {
    const r = cloudRig({ pr: { code: 0, out: JSON.stringify({ headRefName: 'main', isCrossRepository: true }) } });
    expect(await r.ex.run(work(), r.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/fork/), noRetry: true });
    expect(r.calls.some((c) => c.cmd === 'claude')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.fail
  // @req FR:reactor/sweep-driver/cloud.start
  it('names a failed start, deletes the clone, and does not retry a known class', async () => {
    const r = cloudRig({ start: { code: 1, out: 'Error: Unable to create cloud session' } });
    expect(await r.ex.run(work(), r.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/cloud environment/), noRetry: true });
    expect(existsSync(r.dirs[0]!)).toBe(false);
    const c = cloudRig({ clone: 128 });
    expect(await c.ex.run(work(), c.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/gh auth login/) });
  });
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('ends with no result after the wait, with the link, and no retry', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' } });
    const out = await r.ex.run(work(), r.ctx());
    expect(out).toEqual({ status: 'failed', error: 'No result in 5 min. Open the session: https://claude.ai/code/session_01ABC', noRetry: true });
    expect(r.time()).toBe(5 * 60_000);
    expect(r.ex.timeoutMs!()).toBe(10 * 60_000);
  });
  // @req FR:reactor/sweep-driver/cloud.stop
  it('ends only the tracking on a stop and names the link', async () => {
    const r = cloudRig();
    const ac = new AbortController();
    const ctx = r.ctx(ac.signal);
    const spawned = ctx.spawned;
    ctx.spawned = (i) => { spawned(i); ac.abort(); };
    expect(await r.ex.run(work(), ctx)).toEqual({ status: 'cancelled', error: 'Reactor stopped tracking. Stop the session at https://claude.ai/code/session_01ABC' });
  });
  // @req FR:reactor/sweep-driver/cloud.capacity
  it('holds a new run while the cloud limit is full', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudMax': '1' }, polls: [comment('run9')] });
    expect(r.ex.admit!()).toBeUndefined();
    const going = r.ex.run(work(), r.ctx());
    expect(r.ex.admit!()).toMatch(/limit is 1/);
    await going;
    expect(r.ex.admit!()).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.stop
  it('shows each active cloud run as a session of Reactor with its link, not stoppable', () => {
    const run = (id: string, status: Run['status'], backend = 'cloud'): Run => ({ id, key: 'o/r#7', kind: 'review', backend, startedAt: '2026-12-17T10:00:00Z', status, servers: 0, attempt: 1, url: 'https://claude.ai/code/s1' });
    expect(cloudSessions([run('a', 'running'), run('b', 'done'), run('c', 'running', 'cli')])).toEqual([
      { id: 'a', name: 'o/r#7', kind: 'cloud', kindLabel: 'Cloud', folder: '', startedAt: '2026-12-17T10:00:00Z', cpu: 0, memMB: 0, status: 'active', owner: 'reactor', pid: 0, stoppable: false, url: 'https://claude.ai/code/s1' },
    ]);
  });
});

/** A clock that only moves when the test says so. */
const stillClock: Clock = { now: () => 0, every: () => () => undefined, after: () => () => undefined };
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

/** An executor whose runs end when the test says so. */
function held(name: string, place: 'local' | 'cloud', can: (w: Work) => boolean, admit?: () => string | undefined) {
  const started: { work: Work; ctx: RunContext; finish: (o: Outcome) => void }[] = [];
  const ex: SweepExecutor = {
    name, place, canRun: can, ...(admit ? { admit } : {}),
    run: (w, ctx) => new Promise<Outcome>((ok) => { started.push({ work: w, ctx, finish: ok }); ctx.spawned(place === 'cloud' ? { backend: name, url: 'https://claude.ai/code/s1' } : { backend: 'cli', pid: 100 + started.length }); }),
  };
  return { ex, started };
}

describe('driver with a cloud executor', () => {
  function rig(admit?: () => string | undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-cdrv-'));
    let n = 0;
    const values = { 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '1' };
    const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n++)), id: () => `q${n}` });
    const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
    const cloud = held('cloud', 'cloud', (w) => w.key.startsWith('c/'), admit);
    const local = held('ui', 'local', () => true);
    const driver = createDriver({
      executors: [cloud.ex, local.ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry,
      governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() },
      values: () => values, clock: stillClock, file: join(dir, 'driver.json'),
    });
    const queue = (key: string) => dispatcher.dispatch({ key, kind: 'review', repoClass: 'catalyst', command: '/c review' });
    return { driver, registry, dispatcher, cloud, local, queue };
  }
  // @req FR:reactor/sweep-driver/cloud.capacity
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.prompt
  it('does not count a cloud run against the sessions of this Mac, and keeps its link and run id', async () => {
    const r = rig();
    r.queue('c/r#1');
    r.queue('c/r#2');
    r.queue('l/r#3');
    await r.driver.tick();
    expect(r.cloud.started).toHaveLength(2);
    expect(r.local.started).toHaveLength(1);
    expect(r.driver.view().capacity.meters.find((m) => m.kind === 'sessions')!.used).toBe(1);
    const run = r.registry.list().find((x) => x.key === 'c/r#1')!;
    expect(run.url).toBe('https://claude.ai/code/s1');
    expect(r.cloud.started[0]!.ctx.runId).toBe(run.id);
  });
  // @req FR:reactor/sweep-driver/cloud.capacity
  it('holds cloud runs at the cloud limit and still starts a run on this Mac', async () => {
    const r = rig(() => 'full');
    r.queue('c/r#1');
    r.queue('l/r#2');
    await r.driver.tick();
    expect(r.cloud.started).toHaveLength(0);
    expect(r.local.started).toHaveLength(1);
    expect(r.dispatcher.list().find((q) => q.key === 'c/r#1')!.status).toBe('queued');
  });
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('gives up at once on a run that must not retry', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    r.cloud.started[0]!.finish({ status: 'failed', error: 'No result in 60 min.', noRetry: true });
    await flush();
    expect(r.registry.list()[0]!.status).toBe('gaveup');
    expect(r.dispatcher.list()[0]!.status).toBe('failed');
  });
});
