import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { aiActionsOf, createDriver } from '../src/host/driver/driver';
import { createUiExecutor, VERIFY_PROMPT } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import { createDriverRoutes } from '../src/host/driver/routes';
import { LaunchError, type LaunchSpec, type RunHandle, type RunResult, type Runner } from '../src/host/driver/runner';
import { createVerifier, RETEST_MS, VERIFY_MS, NEED_TEST, placeVerifier } from '../src/host/driver/verify';
import { createDispatcher } from '../src/host/dispatch';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const HOUR = 3_600_000;
/** A runner the test scripts; it starts no process. */
function fakeRunner(o: { result?: RunResult; launch?: 'fail'; hang?: boolean } = {}) {
  const specs: LaunchSpec[] = [];
  let cancelled = 0;
  const r: Runner = {
    name: 'cli', ownFolder: false, canLaunch: () => true,
    launch: async (spec): Promise<RunHandle> => {
      specs.push(spec);
      if (o.launch === 'fail') throw new LaunchError('Claude Code is not installed.');
      let finish: (x: RunResult) => void = () => undefined;
      const done = o.hang ? new Promise<RunResult>((ok) => { finish = ok; }) : Promise.resolve(o.result ?? { ok: true, text: 'OK' });
      return { pid: 5, done, cancel: () => { cancelled++; finish({ ok: false, cancelled: true }); } };
    },
  };
  return { r, specs, cancelled: () => cancelled };
}
const scratch = { made: 0, removed: 0 };
const executor = (runners: Runner[]) => createUiExecutor({
  runners, lists: () => ({ allow: ['Read'], deny: ['Bash(gh pr merge:*)'] }), settings: () => '{"hooks":{}}',
  worktrees: { prepare: async () => { throw new Error('a test must not take a worktree'); } },
  scratch: async () => { scratch.made++; return { dir: '/tmp/empty', cleanup: async () => { scratch.removed++; } }; },
  env: { PATH: '/bin', GH_TOKEN: 'secret' },
});
const rig = (runners: Runner[], o: { now?: () => number; runner?: () => string | undefined; timeoutMs?: number } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-verify-'));
  const file = join(dir, 'verify.json');
  let t = Date.UTC(2026, 11, 17, 10);
  const now = o.now ?? (() => t);
  const v = createVerifier({ executor: executor(runners), file, now, runner: o.runner ?? (() => 'cli 2.1.0'), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
  return { v, file, dir, move: (ms: number) => { t += ms; } };
};

describe('AI test', () => {
  /**
   * @req FR:reactor/sweep-driver/verify.same
   * @req FR:reactor/sweep-driver/verify.pass
   */
  it('runs one short prompt through the runner of a real run, with its lists, hook, and clean env, in an empty folder', async () => {
    const f = fakeRunner();
    const r = rig([f.r]);
    const out = await r.v.run();
    expect(out).toMatchObject({ ok: true, backend: 'cli', durationMs: expect.any(Number), at: expect.any(String) });
    expect(f.specs).toHaveLength(1);
    const spec = f.specs[0]!;
    expect(spec.prompt).toBe(VERIFY_PROMPT);
    expect(spec).toMatchObject({ cwd: '/tmp/empty', allow: ['Read'], deny: ['Bash(gh pr merge:*)'], settings: '{"hooks":{}}', maxTurns: 1 });
    expect(spec.env.GH_TOKEN).toBeUndefined();
    expect(scratch.removed).toBe(scratch.made);
  });
  /** @req FR:reactor/sweep-driver/verify.pass */
  it('fails when the agent ends well but does not answer OK, or when no backend starts', async () => {
    expect(await rig([fakeRunner({ result: { ok: true, text: 'Sure! Here is a poem.' } }).r]).v.run()).toMatchObject({ ok: false, error: 'The AI gave an unexpected answer.' });
    expect(await rig([fakeRunner({ result: { ok: false, error: 'The AI reported an error: Not logged in · Please run /login' } }).r]).v.run()).toMatchObject({ ok: false, error: 'The AI reported an error: Not logged in · Please run /login' });
    expect(await rig([fakeRunner({ launch: 'fail' }).r]).v.run()).toMatchObject({ ok: false, error: expect.stringContaining('not installed') });
    expect(await rig([]).v.run()).toMatchObject({ ok: false, error: 'Reactor could not start the run. Check Claude Code in Settings, then try again.' });
  });
  /** @req FR:reactor/sweep-driver/verify.same */
  it('stops a test that runs past its limit', async () => {
    const f = fakeRunner({ hang: true });
    const out = await rig([f.r], { timeoutMs: 20 }).v.run();
    expect(out).toMatchObject({ ok: false, error: 'The test took too long, so Reactor stopped it.' });
    expect(f.cancelled()).toBe(1);
    expect(VERIFY_MS).toBe(90_000);
  });
  /** @req FR:reactor/sweep-driver/verify.once */
  it('runs one test at a time and gives a second request the first result', async () => {
    const f = fakeRunner();
    const r = rig([f.r]);
    const [a, b] = await Promise.all([r.v.run(), r.v.run()]);
    expect(a).toBe(b);
    expect(f.specs).toHaveLength(1);
    expect(r.v.view()).toMatchObject({ ok: true });
    expect(r.v.view()!.running).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/verify.persist */
  it('keeps the last result and the proof across a restart', async () => {
    const r = rig([fakeRunner().r]);
    await r.v.run();
    const saved = JSON.parse(readFileSync(r.file, 'utf8'));
    expect(saved).toMatchObject({ last: { ok: true }, proof: { via: 'test', runner: 'cli 2.1.0' } });
    const again = createVerifier({ executor: executor([]), file: r.file, now: () => Date.UTC(2026, 11, 17, 11), runner: () => 'cli 2.1.0' });
    expect(again.proof()).toEqual({ ok: true });
    expect(again.view()).toMatchObject({ ok: true });
  });
});

describe('proof', () => {
  /**
   * @req FR:reactor/sweep-driver/verify.proof
   * @req FR:reactor/sweep-driver/verify.auto
   */
  it('lets runs start before any test, tests first, and holds a proof with no time limit', async () => {
    const r = rig([fakeRunner().r]);
    expect(r.v.proof()).toEqual({ ok: true, pending: true, reason: NEED_TEST });
    expect(r.v.needed()).toBe(true);
    await r.v.run();
    expect(r.v.proof()).toEqual({ ok: true });
    expect(r.v.needed()).toBe(false);
    r.move(365 * 24 * HOUR);
    expect(r.v.proof()).toEqual({ ok: true });
    expect(r.v.needed()).toBe(false);
  });
  /** @req FR:reactor/sweep-driver/verify.proof */
  it('takes a real run that ended well as proof', () => {
    const r = rig([]);
    r.v.ran();
    expect(r.v.proof()).toEqual({ ok: true });
  });
  /** @req FR:reactor/sweep-driver/ai.view.reason */
  it('names the failure of the last test', async () => {
    const r = rig([fakeRunner({ result: { ok: true, text: 'no' } }).r]);
    await r.v.run();
    expect(r.v.proof()).toEqual({ ok: false, reason: 'The AI test failed: The AI gave an unexpected answer.', failed: true });
  });
  /**
   * @req FR:reactor/sweep-driver/verify.notice
   * @req FR:reactor/sweep-driver/verify.auto
   */
  it('answers a failed test as a notice with the fix, and tests again at most every 15 minutes', async () => {
    const r = rig([fakeRunner({ result: { ok: false, error: 'The AI reported an error: Not logged in · Please run /login' } }).r]);
    expect(r.v.notice()).toBeUndefined();
    const t = await r.v.run();
    expect(r.v.notice()).toEqual({ id: 'verify:ai', at: t.at, kind: 'error', text: 'The AI test failed.', details: { explain: 'The AI test failed: The AI reported an error: Not logged in · Please run /login.', runLog: true }, fix: 'Sign in to Claude Code. Reactor checks again before the next run.', action: { label: 'Check again', path: '/api/driver/verify' } });
    expect(r.v.needed()).toBe(false);
    r.move(RETEST_MS);
    expect(r.v.needed()).toBe(true);
    // A real run that ends well clears the notice.
    r.v.ran();
    expect(r.v.notice()).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/verify.proof.drop */
  it('drops the proof on a later failure that no retry can mend, on a sign-out, or a runner change', async () => {
    let runner = 'cli 2.1.0';
    const r = rig([fakeRunner().r], { runner: () => runner });
    await r.v.run();
    r.move(1000);
    r.v.broke('Claude Code is not signed in.');
    expect(r.v.proof()).toEqual({ ok: true, pending: true, reason: NEED_TEST });
    expect(r.v.needed()).toBe(true);
    r.move(1000);
    await r.v.run();
    expect(r.v.proof()).toEqual({ ok: true });
    runner = 'cli 2.2.0';
    expect(r.v.needed()).toBe(true);
  });
});

describe('AI actions gate', () => {
  /**
   * @req FR:reactor/sweep-driver/ai.view.ready
   * @req FR:reactor/sweep-driver/ai.view.reason
   */
  it('offers AI actions only with a proof, and names the test as the fix', () => {
    expect(aiActionsOf(undefined, { ok: true })).toEqual({ ready: true });
    expect(aiActionsOf(undefined, { ok: false, reason: NEED_TEST })).toEqual({ ready: false, reason: NEED_TEST, fix: 'verify' });
    // A setup fix comes first.
    expect(aiActionsOf({ ok: false, checks: [{ id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }] }, { ok: false, reason: NEED_TEST })).toEqual({ ready: false, reason: 'Sign in to Claude Code' });
  });
  /**
   * @req FR:reactor/sweep-driver/verify.proof
   * @req FR:reactor/sweep-driver/verify.proof.drop
   * @req FR:reactor/sweep-driver/verify.persist
   */
  it('takes a run that ended well as proof, drops it on a failure no retry can mend, and answers the test in the view', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-vdrv-'));
    const calls: string[] = [];
    const values = { 'queue.agent.auto': 'true' };
    let proof: { ok: boolean; reason?: string; failed?: boolean; pending?: boolean } = { ok: false, reason: 'The AI test failed: e', failed: true };
    const verifier = { proof: () => proof, view: () => ({ ok: false, at: 'x', durationMs: 1, error: 'e' }), ran: () => { calls.push('ran'); }, broke: (w: string) => { calls.push(`broke:${w}`); } };
    let finish: (s: 'done' | 'failed', e?: string) => void = () => undefined;
    const ex = { name: 'ui', canRun: () => true, run: () => new Promise<{ status: 'done' | 'failed'; error?: string }>((ok) => { finish = (s, e) => ok({ status: s, ...(e ? { error: e } : {}) }); }) };
    const dispatcher = createDispatcher({ file: join(dir, 'd.json') });
    const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry: createRegistry({ file: join(dir, 'r.json') }), governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'drv.json'), verifier });
    expect(driver.view()).toMatchObject({ state: 'waiting', hold: 'check', aiActions: { ready: false, fix: 'verify' }, verify: { ok: false, error: 'e' } });
    proof = { ok: true, pending: true, reason: NEED_TEST };
    expect(driver.view().aiActions).toEqual({ ready: true });
    dispatcher.dispatch({ key: 'o/r#1', kind: 'review', repoClass: 'catalyst' });
    await driver.tick();
    finish('done');
    await driver.idle();
    dispatcher.dispatch({ key: 'o/r#2', kind: 'review', repoClass: 'catalyst' });
    await driver.tick();
    finish('failed', 'Not logged in · Please run /login');
    await driver.idle();
    expect(calls).toEqual(['ran', 'broke:Claude Code is not signed in. Sign in and Reactor tries again.']);
  });
});

describe('silent AI check', () => {
  /**
   * @req FR:reactor/sweep-driver/verify.auto
   * @req FR:reactor/sweep-driver/verify.notice
   */
  it('tests before the first run, holds runs and answers a notice when the test fails, and runs once it passes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-vsil-'));
    const values = { 'queue.agent.auto': 'false' };
    let pass = false;
    const order: string[] = [];
    const runners: Runner[] = [{ name: 'cli', ownFolder: false, canLaunch: () => true, launch: async (spec) => { order.push(spec.maxTurns ? 'test' : 'run'); return { pid: 1, done: Promise.resolve(pass || !spec.maxTurns ? { ok: true, text: 'OK' } : { ok: false, error: 'Not logged in' }), cancel: () => undefined }; } }];
    const ex = createUiExecutor({ runners, lists: () => ({ allow: [], deny: [] }), worktrees: { prepare: async () => ({ dir: '/tmp/x', cleanup: async () => undefined }) }, scratch: async () => ({ dir: '/tmp/empty', cleanup: async () => undefined }), env: {} });
    let t = Date.UTC(2026, 11, 17, 10);
    const verifier = createVerifier({ executor: ex, file: join(dir, 'v.json'), now: () => t, runner: () => 'cli 2.1.0' });
    const dispatcher = createDispatcher({ file: join(dir, 'd.json') });
    const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry: createRegistry({ file: join(dir, 'r.json') }), governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'drv.json'), verifier });
    dispatcher.dispatch({ key: 'o/r#1', kind: 'review', repoClass: 'catalyst' });
    await driver.tick();
    await vi.waitFor(() => expect(verifier.view()?.running).toBeFalsy());
    await driver.tick();
    expect(order).toEqual(['test']);
    expect(driver.view()).toMatchObject({ state: 'waiting', aiActions: { ready: false, fix: 'verify' }, notices: [{ id: 'signin', kind: 'error', details: expect.objectContaining({ cause: expect.stringMatching(/Not logged in/) }), action: { label: 'Sign in', path: '/api/driver/sign-in' } }] });
    pass = true;
    t += RETEST_MS;
    await driver.tick();
    await vi.waitFor(() => expect(order).toEqual(['test', 'test', 'run']));
    expect(driver.view().notices).toBeUndefined();
  });
});

describe('verify route', () => {
  let host: RunningHost | undefined;
  /**
   * @req FR:reactor/sweep-driver/verify.@http
   * @req FR:reactor/sweep-driver/$verification
   */
  it('runs the test on POST and refuses GET', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-vroute-'));
    const values = { 'queue.agent.auto': 'true' };
    const driver = createDriver({ executors: [], dispatcher: createDispatcher({ file: join(dir, 'd.json') }), comments: { list: () => [], consume: () => undefined }, registry: createRegistry({ file: join(dir, 'r.json') }), governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'drv.json') });
    let runs = 0;
    const verify = async () => { runs++; return { ok: true, at: '2026-12-17T10:00:00.000Z', durationMs: 900, backend: 'cli' }; };
    host = await startHost({ store: createStore({ read: async () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now }), port: 0, extras: { driver: createDriverRoutes(driver, undefined, verify) } });
    const url = `http://127.0.0.1:${host.port}/api/driver/verify`;
    expect((await fetch(url)).status).toBe(405);
    const res = await fetch(url, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, at: '2026-12-17T10:00:00.000Z', durationMs: 900, backend: 'cli' });
    expect(runs).toBe(1);
    await host.close();
  });
});

describe('verify by place', () => {
  // @req FR:reactor/sweep-driver/verify.place
  it('runs no local test and shows no local notice while runs go to the cloud', () => {
    let cloud = true;
    const v = { proof: () => ({ ok: false, reason: 'r' }), view: () => undefined, ran: () => undefined, broke: () => undefined, needed: () => true, run: async () => ({ ok: true }), notice: () => ({ id: 'n', at: '', kind: 'error' as const, text: 't' }) } as never;
    const p = placeVerifier(v, () => cloud);
    expect([p.needed(), p.proof().ok, p.notice()]).toEqual([false, true, undefined]);
    cloud = false;
    expect([p.needed(), p.proof().ok, p.notice()?.id]).toEqual([true, false, 'n']);
  });
});
