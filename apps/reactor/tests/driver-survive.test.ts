import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { adoptRun, KEEP_BYTES, prepareRuns, sameProcess } from '../src/host/driver/adopt';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, SweepExecutor, Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import { cliRunner, type RunHandle } from '../src/host/driver/runner';
import type { Sampler } from '../src/host/driver/sampler';
import type { Run } from '../src/host/driver/types';

/** A table of processes the test edits: pid to start time in ms. */
const table = (rows: Record<number, number> = {}) => ({ rows, startOf: (pid: number) => rows[pid] });
/** A repeat the test runs by hand. */
const ticker = () => { const fns: (() => void)[] = []; return { every: (fn: () => void) => { fns.push(fn); return () => { fns.splice(fns.indexOf(fn), 1); }; }, run: () => { for (const f of [...fns]) f(); }, count: () => fns.length }; };
/** An output file the test appends to. */
const file = () => { let text = ''; return { add: (l: object) => { text += `${JSON.stringify(l)}\n`; }, read: (_f: string, at: number) => Buffer.from(text).subarray(at) }; };
const run = (over: Partial<Run> = {}): Run => ({ id: 'run1', key: 'o/r#5', kind: 'sweep', backend: 'cli', startedAt: '2026-12-18T10:00:00Z', status: 'running', servers: 0, attempt: 1, pid: 77, outFile: '/runs/run1.jsonl', procStart: 1_000_000, request: 'q1', ...over });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i++) await tick(); };

describe('a run that outlives the host', () => {
  /** @req FR:reactor/sweep-driver/run.survive */
  it('adopts only a pid that runs the same process: the start time must match, and a reused pid is left alone', () => {
    const t = table({ 77: 1_000_500 });
    expect(sameProcess(t.startOf, 77, 1_000_000)).toBe(true);
    expect(adoptRun(run(), { startOf: t.startOf, read: file().read, every: ticker().every })).toBeDefined();
    // The pid belongs to another process now.
    t.rows[77] = 5_000_000;
    expect(adoptRun(run(), { startOf: t.startOf, read: file().read, every: ticker().every })).toBeUndefined();
    // No such process, no output file, or no recorded start.
    expect(adoptRun(run(), { startOf: () => undefined })).toBeUndefined();
    expect(adoptRun(run({ outFile: undefined }), { startOf: t.startOf })).toBeUndefined();
    expect(adoptRun(run({ procStart: undefined }), { startOf: t.startOf })).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/run.survive */
  it('ends with the result in the output file once its process is gone, and reads the output while it runs', async () => {
    const t = table({ 77: 1_000_000 });
    const f = file();
    const tk = ticker();
    const h = adoptRun(run(), { startOf: t.startOf, read: f.read, every: tk.every })!;
    let ended = false;
    void h.done.then(() => { ended = true; });
    f.add({ type: 'system', session_id: 'sess-1234567' });
    tk.run();
    await flush();
    expect(ended).toBe(false);
    f.add({ type: 'result', is_error: false, result: 'Reviewed the PR.', session_id: 'sess-1234567' });
    delete t.rows[77];
    tk.run();
    await expect(h.done).resolves.toEqual({ ok: true, sessionId: 'sess-1234567', report: 'Reviewed the PR.' });
    expect(tk.count()).toBe(0);
  });
  /** @req FR:reactor/sweep-driver/run.survive.finished */
  it('ends a run whose process finished while Reactor was closed with the result in its output file, and starts no second run', async () => {
    const t = table({});
    const f = file();
    f.add({ type: 'system', session_id: 'sess-1234567' });
    f.add({ type: 'result', is_error: false, result: 'Updated the PR.', session_id: 'sess-1234567' });
    const tk = ticker();
    const h = adoptRun(run(), { startOf: t.startOf, read: f.read, every: tk.every })!;
    expect(h).toBeDefined();
    expect(tk.count()).toBe(0);
    await expect(h.done).resolves.toEqual({ ok: true, sessionId: 'sess-1234567', report: 'Updated the PR.' });
    // A pid that another process uses now changes nothing: the result is in the file.
    t.rows[77] = 9_000_000;
    expect(adoptRun(run(), { startOf: t.startOf, read: f.read, every: tk.every })).toBeDefined();
    // No result in the file: it is no run to adopt.
    const g = file();
    g.add({ type: 'system', session_id: 'sess-1234567' });
    expect(adoptRun(run(), { startOf: table({}).startOf, read: g.read, every: tk.every })).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/run.survive */
  it('fails a run whose process is gone with no result, and carries the error of an error result', async () => {
    const t = table({ 77: 1_000_000 });
    const f = file();
    const tk = ticker();
    const h = adoptRun(run(), { startOf: t.startOf, read: f.read, every: tk.every })!;
    delete t.rows[77];
    tk.run();
    await expect(h.done).resolves.toMatchObject({ ok: false, retryable: true, error: 'The run ended while Reactor was closed, with no result.' });
    const t2 = table({ 77: 1_000_000 });
    const f2 = file();
    const tk2 = ticker();
    const h2 = adoptRun(run(), { startOf: t2.startOf, read: f2.read, every: tk2.every })!;
    f2.add({ type: 'result', is_error: true, result: 'Not signed in.' });
    delete t2.rows[77];
    tk2.run();
    await expect(h2.done).resolves.toMatchObject({ ok: false, retryable: false, error: 'The AI reported an error: Not signed in.' });
  });
  /** @req FR:reactor/sweep-driver/run.survive.refused */
  it('stops an adopted run that keeps trying refused steps, and ends it as refused, with no retry', async () => {
    const t = table({ 77: 1_000_000 });
    const f = file();
    const tk = ticker();
    const killed: number[] = [];
    const h = adoptRun(run(), { startOf: t.startOf, read: f.read, every: tk.every, kill: (p) => { killed.push(p); } })!;
    for (let i = 0; i < 8; i++) {
      expect(killed).toEqual([]);
      f.add({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: `git rebase origin/dev ${i}` } }] } });
      f.add({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, is_error: true, content: 'This command requires approval' }] } });
      tk.run();
    }
    tk.run();
    tk.run();
    expect(killed).toEqual([77]);
    delete t.rows[77];
    tk.run();
    await expect(h.done).resolves.toMatchObject({ ok: false, retryable: false, error: expect.stringContaining('does not give') });
  });
  /** @req FR:reactor/sweep-driver/run.survive.send */
  it('stops its process on cancel, and sends a message by resuming the session once the pipe is gone', async () => {
    const t = table({ 77: 1_000_000 });
    const f = file();
    const tk = ticker();
    const killed: number[] = [];
    const sent: [string, string][] = [];
    const h = adoptRun(run({ cwd: '/w/1' }), { startOf: t.startOf, read: f.read, every: tk.every, kill: (p) => { killed.push(p); delete t.rows[p]; }, resume: (id, text) => { sent.push([id, text]); return true; } })!;
    expect(h.send!('save progress')).toBe(false);
    f.add({ type: 'system', session_id: 'sess-1234567' });
    tk.run();
    expect(h.open!()).toBe(true);
    expect(h.send!('save progress')).toBe(true);
    expect(sent).toEqual([['sess-1234567', 'save progress']]);
    h.cancel();
    expect(killed).toEqual([77]);
    tk.run();
    await expect(h.done).resolves.toEqual({ ok: false, cancelled: true });
  });
  /** @req FR:reactor/sweep-driver/run.survive */
  it('starts the agent with its output in a file, reads it as it grows, and lets the run go at quit', async () => {
    const child = new EventEmitter() as EventEmitter & { pid: number; stdin: { end: () => void; on: () => void; write: () => void }; unref: () => void; unrefs: number };
    child.pid = 99; child.unrefs = 0; child.unref = () => { child.unrefs++; };
    child.stdin = { end: () => undefined, on: () => undefined, write: () => undefined };
    let seen: { stdio?: unknown; detached?: boolean } = {};
    const f = file();
    const tk = ticker();
    const opened: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, _a: string[], o: typeof seen) => { seen = o; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'win32', files: { open: (p) => { opened.push(p); return 7; }, close: () => undefined, read: f.read }, every: tk.every, input: () => 'stream' });
    const h = await r.launch({ prompt: 'p', cwd: '/w', allow: [], deny: [], env: {}, work: { id: 'q1', key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', at: '' }, outFile: '/runs/run1.jsonl' });
    // No pipe for the output, so the run does not end with this process; the group is its own on every OS.
    expect(seen.stdio).toEqual(['pipe', 7, 7]);
    expect(seen.detached).toBe(true);
    expect(opened).toEqual(['/runs/run1.jsonl']);
    f.add({ type: 'result', is_error: false, result: 'Done.', session_id: 'sess-1234567' });
    tk.run();
    h.release!();
    await expect(h.done).resolves.toEqual({ ok: false, cancelled: true, detached: true });
    expect(child.unrefs).toBe(1);
    // The same file gives the result when the process ends in time.
    const child2 = new EventEmitter() as typeof child;
    child2.pid = 100; child2.stdin = child.stdin; child2.unref = () => undefined;
    const r2 = cliRunner({ spawn: (() => { setTimeout(() => child2.emit('spawn'), 0); return child2; }) as never, platform: 'darwin', files: { open: () => 8, close: () => undefined, read: f.read }, every: tk.every });
    const h2 = await r2.launch({ prompt: 'p', cwd: '/w', allow: [], deny: [], env: {}, work: { id: 'q1', key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', at: '' }, outFile: '/runs/run2.jsonl' });
    child2.emit('close', 0);
    await expect(h2.done).resolves.toMatchObject({ ok: true, report: 'Done.', sessionId: 'sess-1234567' });
  });
  /** @req FR:reactor/sweep-driver/run.survive.tidy */
  it('removes old output files, cuts a big file of an ended run to its tail, and leaves an active run alone', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'reactor-runs-')), 'runs');
    mkdirSync(dir, { recursive: true });
    const day = 86_400_000;
    const now = Date.now();
    const put = (id: string, size: number, ageDays: number, tail = 'END') => { const f = join(dir, `${id}.jsonl`); writeFileSync(f, Buffer.concat([Buffer.alloc(size - tail.length, 97), Buffer.from(tail)])); utimesSync(f, new Date(now - ageDays * day), new Date(now - ageDays * day)); return f; };
    const old = put('old', 100, 4);
    const big = put('big', KEEP_BYTES + 10, 0);
    const live = put('live', KEEP_BYTES + 10, 0);
    const small = put('small', 1000, 1);
    prepareRuns(dir, new Set(['live']), now);
    expect(existsSync(old)).toBe(false);
    expect(statSync(big).size).toBe(1024 * 1024);
    expect(readFileSync(big, 'utf8').endsWith('END')).toBe(true);
    expect(statSync(live).size).toBe(KEEP_BYTES + 10);
    expect(statSync(small).size).toBe(1000);
  });
  /** @req FR:reactor/sweep-driver/run.survive */
  it('makes the folder of the output files', () => {
    expect(prepareRuns(join(mkdtempSync(join(tmpdir(), 'reactor-runs-')), 'runs'), new Set())).toMatch(/runs$/);
  });
});

/** A clock that never fires. */
const idle: Clock = { now: () => 0, every: () => () => undefined, after: () => () => undefined };

describe('a restart of the driver', () => {
  const mk = (dir: string, over: { adopt?: (r: Run) => RunHandle | undefined; hold?: (cwd: string) => () => void; executor?: SweepExecutor; clock?: Clock } = {}) => {
    const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, 0)), id: () => 'q1' });
    const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => 'run1' });
    const governor = createGovernor({ limits: () => parseLimits({}) });
    const sampler: Sampler = { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() };
    const reaped: number[][] = [];
    const driver = createDriver({ executors: [over.executor!], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: over.clock ?? idle, file: join(dir, 'driver.json'), reap: (p) => reaped.push(p), ...(over.adopt ? { adopt: over.adopt } : {}), ...(over.hold ? { holdFolder: over.hold } : {}) });
    return { dispatcher, registry, driver, reaped };
  };
  /** @req FR:reactor/sweep-driver/run.survive */
  it('lets a run go at quit, keeps it active and its request claimed, and adopts it at the next start with no reap and no reset', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-surv-'));
    const aborted: unknown[] = [];
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (_w: Work, ctx) => new Promise<Outcome>((ok) => {
      ctx.signal.addEventListener('abort', () => { aborted.push(ctx.signal.reason); ok({ status: 'cancelled', detached: true }); }, { once: true });
      ctx.spawned({ backend: 'cli', pid: 77, outFile: '/runs/run1.jsonl', procStart: 1_000_000, cwd: '/w/1' });
    }) };
    const a = mk(dir, { executor: ex });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.driver.start();
    await a.driver.tick();
    await flush();
    expect(a.registry.active()).toHaveLength(1);
    await a.driver.stop();
    expect(aborted).toEqual(['shutdown']);
    // Nothing ended the run or gave the request back.
    expect(a.registry.active().map((r) => r.status)).toEqual(['running']);
    expect(a.dispatcher.list().map((r) => r.status)).toEqual(['claimed']);
    // The next host finds the run, the process, and the file.
    let finish!: (r: { ok: boolean; report?: string }) => void;
    const handle: RunHandle = { pid: 77, done: new Promise((ok) => { finish = ok; }), cancel: () => undefined, open: () => false };
    const adopted: Run[] = [];
    const held: string[] = [];
    const released: string[] = [];
    const b = mk(dir, { executor: { name: 'ui', canRun: () => true, run: async () => ({ status: 'done' }) }, adopt: (r) => { adopted.push(r); return handle; }, hold: (cwd) => { held.push(cwd); return () => { released.push(cwd); }; } });
    b.driver.start();
    await flush();
    expect(adopted.map((r) => [r.id, r.pid, r.outFile, r.procStart, r.cwd])).toEqual([['run1', 77, '/runs/run1.jsonl', 1_000_000, '/w/1']]);
    expect(b.reaped).toEqual([]);
    expect(b.registry.active().map((r) => r.status)).toEqual(['running']);
    expect(b.dispatcher.list().map((r) => r.status)).toEqual(['claimed']);
    expect(held).toEqual(['/w/1']);
    expect(released).toEqual([]);
    finish({ ok: true, report: 'Reviewed.' });
    await flush();
    expect(released).toEqual(['/w/1']);
    expect(b.registry.list()[0]).toMatchObject({ status: 'done' });
    expect(b.dispatcher.list().map((r) => r.status)).toEqual(['done']);
  });
  /** @req FR:reactor/sweep-driver/run.survive.refused */
  it('fails an adopted run whose report asks the owner to allow a step, and gives its request no retry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-surv-'));
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (_w: Work, ctx) => new Promise<Outcome>((ok) => {
      ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled', detached: true }), { once: true });
      ctx.spawned({ backend: 'cli', pid: 77, outFile: '/runs/run1.jsonl', procStart: 1_000_000, cwd: '/w/1' });
    }) };
    const a = mk(dir, { executor: ex });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.driver.start();
    await a.driver.tick();
    await flush();
    await a.driver.stop();
    let finish!: (r: { ok: boolean; report?: string; refused?: { tool: string; command?: string }[] }) => void;
    const handle: RunHandle = { pid: 77, done: new Promise((ok) => { finish = ok; }), cancel: () => undefined, open: () => false };
    const b = mk(dir, { executor: { name: 'ui', canRun: () => true, run: async () => ({ status: 'done' }) }, adopt: () => handle });
    b.driver.start();
    await flush();
    finish({ ok: true, report: 'I could not run git. Please allow the git command so I can finish.', refused: [{ tool: 'Bash', command: 'git status' }] });
    await flush();
    expect(b.registry.list()[0]).toMatchObject({ status: 'gaveup' });
    expect(b.dispatcher.list().map((r) => r.status)).toEqual(['failed']);
  });
  /** @req FR:reactor/sweep-driver/run.timeout.local */
  it('stops an adopted run at the safety limit, counted from the adoption, and ends it with a plain cause', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-surv-'));
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (_w: Work, ctx) => new Promise<Outcome>((ok) => {
      ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled', detached: true }), { once: true });
      ctx.spawned({ backend: 'cli', pid: 77, outFile: '/runs/run1.jsonl', procStart: 1_000_000, cwd: '/w/1' });
    }) };
    const a = mk(dir, { executor: ex });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.driver.start();
    await a.driver.tick();
    await flush();
    await a.driver.stop();
    const timers: { ms: number; fn: () => void }[] = [];
    const clock: Clock = { now: () => 0, every: () => () => undefined, after: (fn, ms) => { timers.push({ ms, fn }); return () => undefined; } };
    let stopped = 0;
    let finish!: (r: { ok: boolean; cancelled?: boolean }) => void;
    const handle: RunHandle = { pid: 77, done: new Promise((ok) => { finish = ok; }), cancel: () => { stopped++; finish({ ok: false, cancelled: true }); }, open: () => false };
    const b = mk(dir, { executor: { name: 'ui', canRun: () => true, run: async () => ({ status: 'done' }) }, adopt: () => handle, clock });
    b.driver.start();
    await flush();
    const limit = timers.find((x) => x.ms === 3_600_000);
    expect(limit).toBeDefined();
    limit!.fn();
    await flush();
    expect(stopped).toBe(1);
    expect(b.registry.list()[0]).toMatchObject({ error: 'The run went past its time limit of 60 min, so Reactor stopped it.' });
    expect(b.registry.active()).toHaveLength(0);
  });
  /** @req FR:reactor/sweep-driver/run.survive */
  it('ends a run that cannot be adopted as failed and queues its request again, and stops only a run with no output file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-surv-'));
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: async () => ({ status: 'done' }) };
    const a = mk(dir, { executor: ex });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.dispatcher.claim('q1');
    a.registry.start({ key: 'o/r#5', kind: 'sweep', backend: 'cli', request: 'q1', pid: 70 });
    a.registry.update('run1', { status: 'running', outFile: '/runs/run1.jsonl', procStart: 1 });
    const b = mk(dir, { executor: ex, adopt: () => undefined });
    b.driver.start();
    expect(b.registry.list()[0]).toMatchObject({ status: 'failed' });
    expect(b.dispatcher.list().map((r) => r.status)).toEqual(['queued']);
    // With an output file, the pid is not stopped: it may belong to another process now.
    expect(b.reaped).toEqual([]);
  });
});

describe('an adopted run at a quit', () => {
  /** @req FR:reactor/sweep-driver/run.stop.quit */
  it('ends its wait when it is let go, so the stop of the driver returns', async () => {
    const t = table({ 77: 1_000_000 });
    const h = adoptRun(run(), { startOf: t.startOf, read: file().read, every: ticker().every })!;
    let got: unknown;
    void h.done.then((r) => { got = r; });
    h.release!();
    await flush();
    expect(got).toMatchObject({ detached: true });
  });
});
