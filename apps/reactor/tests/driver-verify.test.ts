import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiActionsOf, createDriver } from '../src/host/driver/driver';
import { createUiExecutor, VERIFY_PROMPT } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import { createDriverRoutes } from '../src/host/driver/routes';
import { LaunchError, type LaunchSpec, type RunHandle, type RunResult, type Runner } from '../src/host/driver/runner';
import { createVerifier, PROOF_MS, RENEW_MS, VERIFY_MS, NEED_TEST } from '../src/host/driver/verify';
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
      if (o.launch === 'fail') throw new LaunchError('Claude Code is not installed: the `claude` command was not found.');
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
    expect(await rig([fakeRunner({ result: { ok: true, text: 'Sure! Here is a poem.' } }).r]).v.run()).toMatchObject({ ok: false, error: 'The agent did not answer OK.' });
    expect(await rig([fakeRunner({ result: { ok: false, error: 'The agent reported an error: Not logged in · Please run /login' } }).r]).v.run()).toMatchObject({ ok: false, error: 'The agent reported an error: Not logged in · Please run /login' });
    expect(await rig([fakeRunner({ launch: 'fail' }).r]).v.run()).toMatchObject({ ok: false, error: expect.stringContaining('not installed') });
    expect(await rig([]).v.run()).toMatchObject({ ok: false, error: 'No backend could start the run.' });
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
  /** @req FR:reactor/sweep-driver/verify.proof */
  it('asks for a test before any proof, and holds a proof for 24 hours', async () => {
    const r = rig([fakeRunner().r]);
    expect(r.v.proof()).toEqual({ ok: false, reason: NEED_TEST });
    await r.v.run();
    expect(r.v.proof()).toEqual({ ok: true });
    r.move(PROOF_MS - 1);
    expect(r.v.proof().ok).toBe(true);
    r.move(2);
    expect(r.v.proof()).toEqual({ ok: false, reason: NEED_TEST });
    expect(PROOF_MS).toBe(24 * HOUR);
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
    expect(r.v.proof()).toEqual({ ok: false, reason: 'The AI test failed: The agent did not answer OK.', failed: true });
  });
  /** @req FR:reactor/sweep-driver/verify.proof.drop */
  it('drops the proof on a later failure that no retry can mend, on a sign-out, or a runner change', async () => {
    let runner = 'cli 2.1.0';
    const r = rig([fakeRunner().r], { runner: () => runner });
    await r.v.run();
    r.move(1000);
    r.v.broke('Claude Code is not signed in.');
    expect(r.v.proof()).toEqual({ ok: false, reason: NEED_TEST });
    r.move(1000);
    await r.v.run();
    expect(r.v.proof().ok).toBe(true);
    runner = 'cli 2.2.0';
    expect(r.v.proof()).toEqual({ ok: false, reason: NEED_TEST });
  });
  /** @req FR:reactor/sweep-driver/verify.proof.renew */
  it('is due for a test again only when the proof ended by time, at most once an hour', async () => {
    const r = rig([fakeRunner().r]);
    expect(r.v.due()).toBe(false);
    await r.v.run();
    expect(r.v.due()).toBe(false);
    r.move(PROOF_MS + 1);
    expect(r.v.due()).toBe(true);
    r.v.tried();
    expect(r.v.due()).toBe(false);
    r.move(RENEW_MS);
    expect(r.v.due()).toBe(true);
    r.v.broke('Claude Code is not signed in.');
    expect(r.v.due()).toBe(false);
    expect(RENEW_MS).toBe(HOUR);
  });
});

describe('AI actions gate', () => {
  const on = { enabled: true, state: 'running' as const };
  /**
   * @req FR:reactor/sweep-driver/ai.view.ready
   * @req FR:reactor/sweep-driver/ai.view.reason
   */
  it('offers AI actions only with a proof, and names the test as the fix', () => {
    expect(aiActionsOf(on, undefined, { ok: true })).toEqual({ ready: true });
    expect(aiActionsOf(on, undefined, { ok: false, reason: NEED_TEST })).toEqual({ ready: false, reason: NEED_TEST, fix: 'verify' });
    expect(aiActionsOf({ enabled: true, state: 'paused', pausedBy: 'owner' }, undefined, { ok: false, reason: NEED_TEST })).toEqual({ ready: false, reason: NEED_TEST, fix: 'verify' });
    // A setup fix comes first.
    expect(aiActionsOf({ enabled: false, state: 'off' }, undefined, { ok: false, reason: NEED_TEST })).toMatchObject({ reason: 'Auto-run is not set up', fix: 'setup' });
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
    const verifier = { proof: () => ({ ok: false, reason: NEED_TEST }), view: () => ({ ok: false, at: 'x', durationMs: 1, error: 'e' }), ran: () => { calls.push('ran'); }, broke: (w: string) => { calls.push(`broke:${w}`); } };
    let finish: (s: 'done' | 'failed', e?: string) => void = () => undefined;
    const ex = { name: 'ui', canRun: () => true, run: () => new Promise<{ status: 'done' | 'failed'; error?: string }>((ok) => { finish = (s, e) => ok({ status: s, ...(e ? { error: e } : {}) }); }) };
    const dispatcher = createDispatcher({ file: join(dir, 'd.json') });
    const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry: createRegistry({ file: join(dir, 'r.json') }), governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'drv.json'), verifier });
    expect(driver.view()).toMatchObject({ aiActions: { ready: false, fix: 'verify' }, verify: { ok: false, error: 'e' } });
    dispatcher.dispatch({ key: 'o/r#1', kind: 'review', repoClass: 'catalyst' });
    await driver.tick();
    finish('done');
    await driver.idle();
    dispatcher.dispatch({ key: 'o/r#2', kind: 'review', repoClass: 'catalyst' });
    await driver.tick();
    finish('failed', 'Not logged in · Please run /login');
    await driver.idle();
    expect(calls).toEqual(['ran', 'broke:Claude Code is not signed in. Sign in, then resume.']);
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
