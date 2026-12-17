import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { createUiExecutor, type Work } from '../src/host/driver/executor';
import { LaunchError, cliRunner, killTree, managerRunner, sdkRunner, type LaunchSpec, type RunHandle, type RunResult, type Runner } from '../src/host/driver/runner';
import { createWorktrees } from '../src/host/driver/worktree';

const work = (o: Partial<Work> = {}): Work => ({ id: 'q1', key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/catalyst:pr-sweep 5', at: '2026-12-17T10:00:00Z', ...o });
const wts = { prepare: async () => ({ dir: '/w/1', cleanup: async () => { cleaned++; } }) };
let cleaned = 0;

/** A runner whose launch and run the test scripts. */
function fakeRunner(name: string, o: { can?: boolean; launch?: 'ok' | 'fail'; result?: RunResult; ownFolder?: boolean } = {}) {
  const specs: LaunchSpec[] = [];
  let finish: (r: RunResult) => void = () => undefined;
  const handle = (): RunHandle => {
    const done = o.result ? Promise.resolve(o.result) : new Promise<RunResult>((r) => { finish = r; });
    return { pid: 77, done, cancel: () => finish({ ok: false, cancelled: true }) };
  };
  const r: Runner = { name, ownFolder: o.ownFolder ?? false, canLaunch: () => o.can ?? true, launch: async (spec) => { specs.push(spec); if (o.launch === 'fail') throw new LaunchError(`${name} down`); return handle(); } };
  return { r, specs, finish: (x: RunResult) => finish(x) };
}
const exec = (runners: Runner[], extra: Partial<Parameters<typeof createUiExecutor>[0]> = {}) => createUiExecutor({ runners, lists: () => ({ allow: ['Read'], deny: ['Bash(gh pr merge:*)'] }), worktrees: wts, env: { PATH: '/bin', GH_TOKEN: 'secret' }, ...extra });
const ctx = () => { const ac = new AbortController(); const spawned: { backend: string; pid?: number }[] = []; return { ac, spawned, c: { signal: ac.signal, spawned: (i: { backend: string; pid?: number }) => spawned.push(i) } }; };

describe('ui executor', () => {
  // @req FR:reactor/sweep-driver/run.backend
  // @req FR:reactor/sweep-driver/run.backend.manager
  it('uses the first backend that can launch, and skips a manager that does not cover the repo', async () => {
    const m = fakeRunner('manager', { can: false });
    const s = fakeRunner('sdk', { can: false });
    const c = fakeRunner('cli', { result: { ok: true } });
    const x = ctx();
    expect(await exec([m.r, s.r, c.r]).run(work(), x.c)).toEqual({ status: 'done' });
    expect(m.specs).toHaveLength(0);
    expect(c.specs).toHaveLength(1);
    expect(x.spawned).toEqual([{ backend: 'cli', pid: 77 }]);
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('tries the next backend only when a launch fails', async () => {
    const m = fakeRunner('manager', { launch: 'fail' });
    const c = fakeRunner('cli', { result: { ok: true } });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toEqual({ status: 'done' });
    expect(m.specs).toHaveLength(1);
    expect(c.specs).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('fails with the last launch error when no backend starts', async () => {
    const m = fakeRunner('manager', { launch: 'fail' });
    const c = fakeRunner('cli', { launch: 'fail' });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toMatchObject({ status: 'failed', error: 'cli down', retryable: false });
  });
  // @req FR:reactor/sweep-driver/run.backend.runfail
  it('does not try the next backend when a run fails', async () => {
    const m = fakeRunner('manager', { result: { ok: false, error: 'bad', retryable: true } });
    const c = fakeRunner('cli', { result: { ok: true } });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toEqual({ status: 'failed', error: 'bad', retryable: true });
    expect(c.specs).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('cancels the handle when the signal aborts', async () => {
    const c = fakeRunner('cli');
    const x = ctx();
    const p = exec([c.r]).run(work(), x.c);
    await new Promise((r) => setTimeout(r, 0));
    x.ac.abort();
    expect(await p).toEqual({ status: 'cancelled' });
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  // @req FR:reactor/sweep-driver/switch.never.prompt
  // @req NFR:reactor/sweep-driver/safe
  it('gives a run the deny list, a prompt that forbids the steps, and no token', async () => {
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r]).run(work(), ctx().c);
    const s = c.specs[0]!;
    expect(s.deny).toContain('Bash(gh pr merge:*)');
    expect(s.prompt).toMatch(/MUST NOT merge/);
    expect(s.env.GH_TOKEN).toBeUndefined();
    expect(s.env.PATH).toBe('/bin');
  });
  // @req FR:reactor/sweep-driver/run.worktree
  it('runs in a worktree it cleans up, except for a backend with its own folder', async () => {
    cleaned = 0;
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r]).run(work(), ctx().c);
    expect(c.specs[0]!.cwd).toBe('/w/1');
    expect(cleaned).toBe(1);
    const m = fakeRunner('manager', { result: { ok: true }, ownFolder: true });
    await exec([m.r]).run(work(), ctx().c);
    expect(cleaned).toBe(1);
  });
  // @req FR:reactor/sweep-driver/merge
  it('ends a done sweep with the guarded merge step, and no other kind', async () => {
    const calls: string[] = [];
    const merge = () => ({ facts: async () => ({ labels: ['Autopilot'], draft: false, gates: 'green' as const, comments: [] }), holders: () => [], autopilotLabel: 'Autopilot', run: async (cmd: string, args: string[]) => { calls.push([cmd, ...args].join(' ')); return { code: 0, out: '' }; }, log: () => undefined });
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r], { merge }).run(work(), ctx().c);
    expect(calls).toEqual(['npx catalyst pr 5']);
    await exec([c.r], { merge }).run(work({ kind: 'review' }), ctx().c);
    expect(calls).toHaveLength(1);
    const f = fakeRunner('cli', { result: { ok: false } });
    await exec([f.r], { merge }).run(work(), ctx().c);
    expect(calls).toHaveLength(1);
  });
});

/** A fake child process. */
function fakeChild(pid = 4242) {
  const c = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stdin: { end: (t: string) => void; on: () => void }; input: string };
  c.pid = pid; c.stdout = new EventEmitter(); c.input = '';
  c.stdin = { end: (t: string) => { c.input = t; }, on: () => undefined };
  return c;
}
const spec = (): LaunchSpec => ({ prompt: 'SECRET PROMPT', cwd: '/w', allow: ['Read', 'Bash(ls:*)'], deny: ['Bash(gh pr merge:*)'], env: { PATH: '/bin' }, work: work() });

describe('cli runner', () => {
  // @req FR:reactor/sweep-driver/switch.never.hook
  it('passes the guard hook settings to claude, and the executor hands them on', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    await r.launch({ ...spec(), settings: '{"hooks":{}}' });
    expect(seen.slice(-2)).toEqual(['--settings', '{"hooks":{}}']);
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r], { settings: () => 'H' }).run(work(), ctx().c);
    expect(c.specs[0]!.settings).toBe('H');
  });
  // @req FR:reactor/sweep-driver/run.backend
  it('spawns claude -p with stream-json, the lists, and the prompt on stdin', async () => {
    const child = fakeChild();
    let seen: { cmd: string; args: string[]; opts: Record<string, unknown> } | undefined;
    const r = cliRunner({ spawn: ((cmd: string, args: string[], opts: Record<string, unknown>) => { seen = { cmd, args, opts }; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch(spec());
    expect(seen!.cmd).toBe('claude');
    expect(seen!.args).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--allowedTools', 'Read,Bash(ls:*)', '--disallowedTools', 'Bash(gh pr merge:*)']);
    expect(seen!.args.join(' ')).not.toContain('SECRET PROMPT');
    expect(seen!.opts).toMatchObject({ cwd: '/w', env: { PATH: '/bin' }, detached: true });
    expect(child.input).toBe('SECRET PROMPT');
    expect(h.pid).toBe(4242);
    child.stdout.emit('data', Buffer.from('{"type":"assistant"}\n{"type":"result","is_error":false}\n'));
    child.emit('close', 0);
    // The exit code is kept for the run details. @req FR:reactor/sweep-driver/registry.record
    expect(await h.done).toEqual({ ok: true, exitCode: 0 });
  });
  /**
   * @req FR:reactor/sweep-driver/verify.same
   * @req FR:reactor/sweep-driver/verify.pass
   */
  it('limits the AI test to one turn and answers its words, and keeps the words of a real run to itself', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), maxTurns: 1 });
    expect(seen.slice(-2)).toEqual(['--max-turns', '1']);
    child.stdout.emit('data', Buffer.from('{"type":"result","is_error":false,"result":"OK"}\n'));
    child.emit('close', 0);
    expect(await h.done).toEqual({ ok: true, exitCode: 0, text: 'OK' });
    const c2 = fakeChild();
    const r2 = cliRunner({ spawn: (() => { setTimeout(() => c2.emit('spawn'), 0); return c2; }) as never, platform: 'darwin' });
    const h2 = await r2.launch(spec());
    c2.stdout.emit('data', Buffer.from('{"type":"result","is_error":false,"result":"I did things"}\n'));
    c2.emit('close', 0);
    expect(await h2.done).toEqual({ ok: true, exitCode: 0 });
  });
  // @req FR:reactor/sweep-driver/run.backend.runfail
  it('reports a failed run as a result, retryable on a crash and not on an agent error', async () => {
    const mk = async () => { const child = fakeChild(); const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never }); return { child, h: await r.launch(spec()) }; };
    const a = await mk();
    a.child.emit('close', 139);
    expect(await a.h.done).toMatchObject({ ok: false, retryable: true });
    const b = await mk();
    b.child.stdout.emit('data', Buffer.from('{"type":"result","is_error":true}\n'));
    b.child.emit('close', 1);
    expect(await b.h.done).toMatchObject({ ok: false, retryable: false });
  });
  // @req FR:reactor/sweep-driver/run.retry.reason
  it('carries the agent message of a failed run, such as a missing sign-in', async () => {
    const child = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never });
    const h = await r.launch(spec());
    child.stdout.emit('data', Buffer.from('{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}\n'));
    child.emit('close', 1);
    expect(await h.done).toMatchObject({ ok: false, error: 'The agent reported an error: Not logged in · Please run /login' });
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('rejects with a LaunchError when claude is not found', async () => {
    const child = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' })), 0); return child; }) as never });
    await expect(r.launch(spec())).rejects.toBeInstanceOf(LaunchError);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('cancels with a polite stop, then a forced stop after the grace time', async () => {
    const child = fakeChild(900);
    const sent: [number, string][] = [];
    const timers: (() => void)[] = [];
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'linux', kill: (p, s) => { sent.push([p, s]); }, timer: (fn) => { timers.push(fn); return undefined; } });
    const h = await r.launch(spec());
    h.cancel(); h.cancel();
    expect(sent).toEqual([[-900, 'SIGTERM']]);
    timers[0]!();
    expect(sent).toEqual([[-900, 'SIGTERM'], [-900, 'SIGKILL']]);
    child.emit('close', null);
    expect(await h.done).toEqual({ ok: false, cancelled: true });
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('drops the forced stop when the run ended in time', async () => {
    const child = fakeChild(901);
    const sent: string[] = [];
    const timers: (() => void)[] = [];
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'linux', kill: (_p, s) => { sent.push(s); }, timer: (fn) => { timers.push(fn); return undefined; } });
    const h = await r.launch(spec());
    h.cancel();
    child.emit('close', 0);
    timers[0]!();
    expect(sent).toEqual(['SIGTERM']);
  });
});

describe('kill tree', () => {
  // @req FR:reactor/sweep-driver/run.cancel
  it('uses taskkill /T, then /T /F, on Windows', () => {
    const calls: string[][] = [];
    const timers: (() => void)[] = [];
    killTree({ pid: 50, platform: 'win32', taskkill: (a) => calls.push(a), timer: (fn) => { timers.push(fn); return undefined; } });
    expect(calls).toEqual([['/PID', '50', '/T']]);
    timers[0]!();
    expect(calls[1]).toEqual(['/PID', '50', '/T', '/F']);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('falls back to the pid when the group is gone, and waits 5 seconds by default', () => {
    const sent: number[] = [];
    let waited = 0;
    killTree({ pid: 7, platform: 'darwin', kill: (p) => { sent.push(p); if (p < 0) throw new Error('ESRCH'); }, timer: (_f, ms) => { waited = ms; return undefined; } });
    expect(sent).toEqual([-7, 7]);
    expect(waited).toBe(5000);
  });
});

describe('other backends', () => {
  // @req FR:reactor/sweep-driver/run.backend
  // @req FR:reactor/sweep-driver/run.backend.stub
  it('reports the SDK and the manager as unavailable until they are built', async () => {
    expect(sdkRunner().canLaunch(work())).toBe(false);
    await expect(sdkRunner().launch(spec())).rejects.toBeInstanceOf(LaunchError);
    expect(managerRunner().canLaunch(work())).toBe(false);
    await expect(managerRunner().launch(spec())).rejects.toBeInstanceOf(LaunchError);
    expect(managerRunner({ covers: () => true, send: async () => ({ done: Promise.resolve({ ok: true }), cancel: () => undefined }) }).canLaunch(work())).toBe(true);
  });
});

describe('worktrees', () => {
  // @req FR:reactor/sweep-driver/run.worktree
  // @req FR:reactor/sweep-driver/run.worktree.owner
  // @req FR:reactor/sweep-driver/run.worktree.prune
  it('adds a detached worktree and never changes the checkout itself', async () => {
    const calls: string[][] = [];
    const w = createWorktrees({ checkouts: () => '/dev', root: () => '/r/wt', git: async (c, a) => { calls.push([c, ...a]); return a.includes('get-url') ? 'git@github.com:O/R.git\n' : ''; }, exists: (p) => p === join('/dev', 'r', '.git'), mkdir: () => undefined, remove: () => undefined });
    const t = await w.prepare(work(), 'run1');
    expect(t.dir).toBe(join('/r/wt', 'run1'));
    expect(calls[0]).toEqual(['git', '-C', join('/dev', 'r'), 'remote', 'get-url', 'origin']);
    expect(calls[1]).toEqual(['git', '-C', join('/dev', 'r'), 'worktree', 'add', '--detach', t.dir]);
    await t.cleanup();
    expect(calls[2]).toEqual(['git', '-C', join('/dev', 'r'), 'worktree', 'remove', '--force', t.dir]);
    expect(calls[3]).toEqual(['git', '-C', join('/dev', 'r'), 'worktree', 'prune']);
    expect(calls.flat().some((x) => /checkout|reset|clean|pull/.test(x))).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('uses an empty folder when the checkout of the same name is another repo or a fork', async () => {
    const calls: string[][] = [];
    const made: string[] = [];
    const w = createWorktrees({ checkouts: () => '/dev', root: () => '/r/wt', git: async (c, a) => { calls.push([c, ...a]); return 'https://github.com/other/r.git'; }, exists: () => true, mkdir: (d) => made.push(d), remove: () => undefined });
    await w.prepare(work(), 'run3');
    expect(calls.some((c) => c.includes('worktree'))).toBe(false);
    expect(made).toEqual([join('/r/wt', 'run3')]);
  });
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('refuses a repo name that walks out of the checkouts folder', async () => {
    const calls: string[][] = [];
    const w = createWorktrees({ checkouts: () => '/dev', root: () => '/r/wt', git: async (c, a) => { calls.push([c, ...a]); return ''; }, exists: () => true, mkdir: () => undefined, remove: () => undefined });
    await w.prepare(work({ key: 'o/..#5' }), 'run4');
    expect(calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/run.worktree.root
  it('uses an empty folder when no checkouts folder is set', async () => {
    const calls: string[][] = [];
    const w = createWorktrees({ checkouts: () => '', root: () => '/r/wt', git: async (c, a) => { calls.push([c, ...a]); return ''; }, exists: () => true, mkdir: () => undefined, remove: () => undefined });
    await w.prepare(work(), 'run5');
    expect(calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/run.worktree
  it('makes an empty folder when there is no checkout', async () => {
    const made: string[] = [];
    const removed: string[] = [];
    const w = createWorktrees({ checkouts: () => '/dev', root: () => '/r/wt', git: async () => { throw new Error('no'); }, exists: () => false, mkdir: (d) => made.push(d), remove: (d) => removed.push(d) });
    const t = await w.prepare(work(), 'run2');
    expect(made).toEqual([join('/r/wt', 'run2')]);
    await t.cleanup();
    expect(removed).toEqual([t.dir]);
  });
});

describe('dispatcher claim and finish', () => {
  const make = () => createDispatcher({ file: join(mkdtempSync(join(tmpdir(), 'reactor-claim-')), 'd.json'), now: () => new Date('2026-12-17T10:00:00Z') });
  // @req FR:reactor/sweep-driver/run.claim
  it('claims a queued request once', () => {
    const d = make();
    const r = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    expect(d.claim(r.id)).toBe(true);
    expect(d.claim(r.id)).toBe(false);
    expect(d.list()[0]!.status).toBe('claimed');
  });
  // @req FR:reactor/sweep-driver/run.output
  it('finishes a claimed request, and leaves a cancelled one cancelled', () => {
    const d = make();
    const r = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    d.claim(r.id);
    d.cancel('o/r#1', 'sweep');
    d.finish(r.id, 'done');
    expect(d.list()[0]!.status).toBe('cancelled');
    const q = d.dispatch({ key: 'o/r#2', kind: 'sweep', repoClass: 'other' });
    d.claim(q.id);
    d.finish(q.id, 'done');
    expect(d.list().find((x) => x.id === q.id)!.status).toBe('done');
  });
  // @req FR:reactor/sweep-driver/run.claim.reconcile
  it('returns claimed requests without a live run to queued', () => {
    const d = make();
    const a = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    const b = d.dispatch({ key: 'o/r#2', kind: 'sweep', repoClass: 'other' });
    d.claim(a.id); d.claim(b.id);
    expect(d.reclaim(new Set([b.id]))).toEqual([a.id]);
    expect(d.list().map((x) => x.status)).toEqual(['queued', 'claimed']);
  });
});
