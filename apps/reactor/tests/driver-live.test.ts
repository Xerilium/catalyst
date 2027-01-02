import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PrSavedComment } from '@xerilium/catalyst-queue/schema';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver } from '../src/host/driver/driver';
import { createUiExecutor, SAVE_STOP_PROMPT, type LiveRun, type Outcome, type RunContext, type SweepExecutor, type Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import { createDriverRoutes } from '../src/host/driver/routes';
import { cliRunner, type LaunchSpec, type RunHandle, type RunResult, type Runner } from '../src/host/driver/runner';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const work = (o: Partial<Work> = {}): Work => ({ id: 'q1', key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/catalyst:pr-sweep 5', at: '2026-12-17T10:00:00Z', ...o });
const spec = (o: Partial<LaunchSpec> = {}): LaunchSpec => ({ prompt: 'SECRET PROMPT', cwd: '/w', allow: [], deny: [], env: { PATH: '/bin' }, work: work(), ...o });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i++) await tick(); };

/** A fake child whose stdin keeps each line and knows when it ended. */
function streamChild(pid = 4300) {
  const c = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stdin: { write: (t: string) => boolean; end: (t?: string) => void; on: () => void }; lines: Record<string, unknown>[]; ended: boolean };
  c.pid = pid; c.stdout = new EventEmitter(); c.lines = []; c.ended = false;
  const take = (t: string) => { for (const l of t.split('\n')) if (l.trim()) c.lines.push(JSON.parse(l) as Record<string, unknown>); };
  c.stdin = { write: (t) => { take(t); return true; }, end: (t) => { if (t) take(t); c.ended = true; }, on: () => undefined };
  return c;
}
const text = (l: Record<string, unknown>) => (l.message as { content: string }).content;
const out = (c: ReturnType<typeof streamChild>, j: Record<string, unknown>) => c.stdout.emit('data', Buffer.from(`${JSON.stringify(j)}\n`));
const streamRunner = (c: ReturnType<typeof streamChild>, seen?: { args: string[] }) => cliRunner({ input: () => 'stream', spawn: ((_c: string, args: string[]) => { if (seen) seen.args = args; setTimeout(() => c.emit('spawn'), 0); return c; }) as never, platform: 'darwin' });

describe('stream input runner', () => {
  // @req FR:reactor/sweep-driver/run.session.early
  it('tells the session id once, as soon as the output names it, not at the end', async () => {
    const c = streamChild();
    const told: string[] = [];
    await streamRunner(c).launch({ ...spec(), onSession: (id: string) => told.push(id) });
    expect(told).toEqual([]);
    out(c, { type: 'system', subtype: 'init', session_id: 'sess-1234567' });
    out(c, { type: 'assistant', session_id: 'sess-1234567' });
    expect(told).toEqual(['sess-1234567']);
  });
  /**
   * @req FR:reactor/sweep-driver/live.input
   * @req FR:reactor/sweep-driver/live.input.auth
   */
  it('starts claude -p with stream-json input on the owner sign-in, and sends the prompt as one user message', async () => {
    const c = streamChild();
    const seen = { args: [] as string[] };
    const h = await streamRunner(c, seen).launch(spec());
    expect(seen.args.slice(0, 6)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
    // No --bare: bare mode skips the owner sign-in and the guard hook.
    expect(seen.args).not.toContain('--bare');
    expect(seen.args.join(' ')).not.toContain('SECRET PROMPT');
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]).toMatchObject({ type: 'user', message: { role: 'user', content: 'SECRET PROMPT' }, parent_tool_use_id: null, uuid: expect.any(String) });
    expect(c.ended).toBe(false);
    expect(typeof h.send).toBe('function');
  });
  /**
   * @req FR:reactor/sweep-driver/live.end
   * @req FR:reactor/sweep-driver/live.send
   */
  it('takes a message while the run works, and ends the input only once each message has its answer', async () => {
    const c = streamChild();
    const h = await streamRunner(c).launch(spec());
    const first = c.lines[0]!.uuid as string;
    expect(h.send!('Also fix the lint error.')).toBe(true);
    const second = c.lines[1]!.uuid as string;
    expect(text(c.lines[1]!)).toBe('Also fix the lint error.');
    out(c, { type: 'result', is_error: false, result: 'first done', user_message_uuids: [first] });
    expect(c.ended).toBe(false);
    out(c, { type: 'result', is_error: false, result: 'lint fixed too', user_message_uuids: [second] });
    expect(c.ended).toBe(true);
    expect(h.send!('late')).toBe(false);
    c.emit('close', 0);
    expect(await h.done).toEqual({ ok: true, exitCode: 0, report: 'lint fixed too' });
  });
  // @req FR:reactor/sweep-driver/live.end
  it('ends the input on a result with no list of answered messages, as an older Claude Code sends', async () => {
    const c = streamChild();
    const h = await streamRunner(c).launch(spec());
    out(c, { type: 'result', is_error: false, result: 'ok', user_message_uuid: c.lines[0]!.uuid });
    expect(c.ended).toBe(true);
    const c2 = streamChild();
    await streamRunner(c2).launch(spec());
    out(c2, { type: 'result', is_error: false, result: 'ok' });
    expect(c2.ended).toBe(true);
    c.emit('close', 0);
    await h.done;
  });
  // @req FR:reactor/sweep-driver/live.input.text
  it('sends plain text and takes no message when the input is text', async () => {
    const c = streamChild();
    let args: string[] = [];
    let piped = '';
    c.stdin.end = (t?: string) => { piped = t ?? ''; c.ended = true; };
    const h = await cliRunner({ input: () => 'text', spawn: ((_c: string, a: string[]) => { args = a; setTimeout(() => c.emit('spawn'), 0); return c; }) as never, platform: 'darwin' }).launch(spec());
    expect(args).not.toContain('--input-format');
    expect(piped).toBe('SECRET PROMPT');
    expect(h.send).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('takes no message once the owner stopped the run', async () => {
    const c = streamChild();
    const r = cliRunner({ input: () => 'stream', spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never, platform: 'linux', kill: () => undefined, timer: () => undefined });
    const h = await r.launch(spec());
    h.cancel();
    expect(h.send!('x')).toBe(false);
  });
});

/** A runner that hands out a handle with send, and finishes when the test says so. */
function liveRunner() {
  const sent: string[] = [];
  let finish: (r: RunResult) => void = () => undefined;
  let open = true;
  const r: Runner = {
    name: 'cli', ownFolder: true, canLaunch: () => true,
    launch: async (): Promise<RunHandle> => ({ pid: 9, done: new Promise<RunResult>((ok) => { finish = (x) => { open = false; ok(x); }; }), cancel: () => finish({ ok: false, cancelled: true }), send: (t) => { if (!open) return false; sent.push(t); return true; } }),
  };
  return { r, sent, finish: (x: RunResult) => finish(x) };
}

describe('ui executor live channel', () => {
  // @req FR:reactor/sweep-driver/live.send
  it('hands the driver a channel to the running agent, which closes when the run ends', async () => {
    const l = liveRunner();
    const ex = createUiExecutor({ runners: [l.r], lists: () => ({ allow: [], deny: [] }), worktrees: { prepare: async () => ({ dir: '/w', cleanup: async () => undefined }) }, env: {} });
    let live: LiveRun | undefined;
    const ac = new AbortController();
    const p = ex.run(work({ kind: 'review' }), { signal: ac.signal, spawned: () => undefined, live: (x) => { live = x; } });
    await flush();
    expect(live!.open()).toBe(true);
    expect(live!.send('hello')).toBe(true);
    expect(l.sent).toEqual(['hello']);
    l.finish({ ok: true, report: 'done' });
    expect(await p).toMatchObject({ status: 'done', report: 'done' });
    expect(live!.open()).toBe(false);
    expect(live!.send('late')).toBe(false);
  });
});

/** An executor whose runs take messages and end when the test says so. */
function liveExecutor() {
  const runs: { work: Work; ctx: RunContext; sent: string[]; open: boolean; finish: (o: Outcome) => void }[] = [];
  const ex: SweepExecutor = {
    name: 'ui', canRun: () => true,
    run: (w, ctx) => new Promise<Outcome>((ok) => {
      const r = { work: w, ctx, sent: [] as string[], open: true, finish: (o: Outcome) => { r.open = false; ok(o); } };
      ctx.signal.addEventListener('abort', () => r.finish({ status: 'cancelled' }), { once: true });
      runs.push(r);
      ctx.spawned({ backend: 'cli', pid: 500 + runs.length });
      ctx.live?.({ open: () => r.open, send: (t) => { if (!r.open) return false; r.sent.push(t); return true; } });
    }),
  };
  return { ex, runs };
}

function rig(comments: PrSavedComment[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-live-'));
  const values: Record<string, string> = { 'queue.agent.auto': 'true' };
  const dispatcher = createDispatcher({ file: join(dir, 'd.json') });
  const registry = createRegistry({ file: join(dir, 'runs.json') });
  const list = { items: [...comments], consumed: [] as PrSavedComment[] };
  const lx = liveExecutor();
  const logs: string[] = [];
  const driver = createDriver({ executors: [lx.ex], dispatcher, comments: { list: () => list.items, consume: (c) => { list.consumed.push(c); list.items = list.items.filter((x) => x !== c); } }, registry, governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'driver.json'), log: (e) => logs.push(e) });
  return { dir, dispatcher, registry, driver, lx, list, logs };
}

describe('driver live messages', () => {
  /**
   * @req FR:reactor/sweep-driver/live.send
   * @req FR:reactor/sweep-driver/live.send.note
   */
  it('sends a new comment to the live run of its PR, consumes it, and notes it in History', async () => {
    const r = rig();
    r.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    await r.driver.tick();
    expect(r.lx.runs).toHaveLength(1);
    const c: PrSavedComment = { key: 'o/r#5', text: 'Use the new API instead.', at: '2026-12-17T10:01:00.000Z' };
    r.list.items.push(c);
    await r.driver.tick();
    expect(r.lx.runs).toHaveLength(1);
    expect(r.lx.runs[0]!.sent).toEqual(['Use the new API instead.']);
    expect(r.list.consumed).toEqual([c]);
    expect(r.driver.view().notes?.at(-1)).toMatchObject({ key: 'o/r#5', kind: 'context', text: expect.stringMatching(/live run/) });
  });
  // @req FR:reactor/sweep-driver/live.send
  it('runs the comment as its own run when the run of the PR takes no message', async () => {
    const r = rig();
    r.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    await r.driver.tick();
    r.lx.runs[0]!.open = false;
    r.list.items.push({ key: 'o/r#5', text: 'later', at: '2026-12-17T10:01:00.000Z' });
    await r.driver.tick();
    expect(r.list.consumed).toHaveLength(0);
    r.lx.runs[0]!.finish({ status: 'done' });
    await flush();
    await r.driver.tick();
    expect(r.lx.runs.map((x) => x.work.kind)).toEqual(['sweep', 'comment']);
  });
  /**
   * @req FR:reactor/sweep-driver/live.savestop
   * @req FR:reactor/sweep-driver/live.savestop.report
   * @req FR:reactor/sweep-driver/monitor.procs.stop
   */
  it('reports canSaveStop while the run takes a message, and Stop and save sends the stop message', async () => {
    const r = rig();
    r.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    await r.driver.tick();
    const id = r.registry.active()[0]!.id;
    expect(r.driver.canSaveStop(id)).toBe(true);
    expect(r.driver.cancel(id, { save: true })).toBeDefined();
    expect(r.lx.runs[0]!.sent).toEqual([SAVE_STOP_PROMPT]);
    expect(r.lx.runs[0]!.ctx.signal.aborted).toBe(false);
    r.lx.runs[0]!.open = false;
    expect(r.driver.canSaveStop(id)).toBe(false);
  });
  // @req FR:reactor/sweep-driver/live.savestop.fallback
  it('stops a run as Stop does when Stop and save cannot reach it', async () => {
    const r = rig();
    r.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    await r.driver.tick();
    const id = r.registry.active()[0]!.id;
    r.lx.runs[0]!.open = false;
    r.driver.cancel(id, { save: true });
    await r.driver.idle();
    expect(r.registry.get(id)!.status).toBe('cancelled');
  });
});

let host: RunningHost | undefined;
describe('save and stop route', () => {
  // @req FR:reactor/sweep-driver/live.savestop
  it('passes save to the driver when the page asks for it', async () => {
    const calls: [string, { save?: boolean } | undefined][] = [];
    const r = rig();
    const driver = { ...r.driver, cancel: (id: string, o?: { save?: boolean }) => { calls.push([id, o]); return { id } as never; } };
    host = await startHost({ store: createStore({ read: async () => ({ v: 1, at: '', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now }), port: 0, extras: { driver: createDriverRoutes(driver) } });
    await fetch(`http://127.0.0.1:${host.port}/api/runs/run-1/cancel?save=1`, { method: 'POST' });
    await fetch(`http://127.0.0.1:${host.port}/api/runs/run-1/cancel`, { method: 'POST' });
    expect(calls).toEqual([['run-1', { save: true }], ['run-1', undefined]]);
    await host.close();
  });
});
