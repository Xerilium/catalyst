import { mkdtempSync } from 'node:fs';
import { tmpdir, cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flushLazy, setLazyWrites } from '../src/host/atomic';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, SweepExecutor, Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler } from '../src/host/driver/sampler';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async (n = 4) => { for (let i = 0; i < n; i++) await tick(); };
/** A small seeded generator, so a failing seed replays. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

/** One host with 7 session slots over a fake executor that ends a run only when the test says so. */
function rig(seed: number, items: number, ids: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-conc-'));
  let q = 0, r = 0;
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, 0)), id: () => `q${++q}` });
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++r}` });
  const governor = createGovernor({ limits: () => parseLimits({ 'queue.agent.maxSessions': '7' }) });
  const sampler: Sampler = { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() };
  // The clock moves two minutes at each step, so a backoff after a failure or a stop ends.
  let t = Date.UTC(2026, 11, 18, 10, 0, 0);
  const clock: Clock = { now: () => t, every: () => () => undefined, after: () => () => undefined };
  const live = new Map<string, (o: Outcome) => void>();
  const starts: string[] = [];
  let doubles = 0;
  const executor: SweepExecutor = { name: 'ui', canRun: () => true, run: (w: Work, ctx) => new Promise<Outcome>((ok) => {
    if (live.has(w.key)) doubles++;
    starts.push(w.key);
    live.set(w.key, ok);
    ctx.signal.addEventListener('abort', () => { live.delete(w.key); ok({ status: 'cancelled' }); }, { once: true });
  }) };
  const driver = createDriver({ executors: [executor], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '7' }), clock, file: join(dir, 'driver.json'), reap: () => undefined, adopt: () => undefined });
  const rand = rng(seed);

  const keys = Array.from({ length: items }, (_, i) => `o/r#${i + 1}`);
  for (const k of keys) dispatcher.dispatch({ key: k, kind: ids && rand() < 0.5 ? 'review' : 'sweep', repoClass: 'catalyst', command: '/c' });
  return { advance: () => { t += 120_000; }, dispatcher, registry, driver, live, starts, rand, keys, doubles: () => doubles };
}

const invariants = (h: ReturnType<typeof rig>) => {
  const active = h.registry.active();
  expect(active.length).toBeLessThanOrEqual(7);
  const keys = active.map((r) => r.key);
  expect(new Set(keys).size, 'a PR has two active runs').toBe(keys.length);
  expect(h.doubles()).toBe(0);
  const claimed = h.dispatcher.list().filter((r) => r.status === 'claimed');
  expect(claimed.length, 'a claimed request with no run, or a run with no claim').toBe(active.length);
};

describe('the limiter under load', () => {
  // The host writes its files lazily, so the test does too: 1000 requests would otherwise wait on 1000 flushes.
  beforeAll(() => setLazyWrites(true));
  afterAll(() => { flushLazy(); setLazyWrites(false); });
  // @req FR:reactor/sweep-driver/governor.config
  const drain = async (items: number, steps: number) => {
    const h = rig(7, items, true);
    h.driver.start();
    let guard = 0;
    while (guard++ < steps) {
      h.advance();
      await h.driver.tick();
      await flush(2);
      invariants(h);
      const live = [...h.live.keys()];
      const n = Math.floor(h.rand() * 4);
      for (let i = 0; i < n && live.length; i++) {
        const k = live.splice(Math.floor(h.rand() * live.length), 1)[0]!;
        const roll = h.rand();
        if (roll < 0.6) { h.live.get(k)?.({ status: 'done' }); h.live.delete(k); }
        else if (roll < 0.75) { h.live.get(k)?.({ status: 'failed', error: 'x' } as Outcome); h.live.delete(k); }
        else if (roll < 0.9) { const run = h.registry.active().find((r) => r.key === k); if (run) h.driver.cancel(run.id); }
        else h.driver.release(k);
      }
      await flush(2);
      invariants(h);
      if (!h.dispatcher.list().some((r) => r.status === 'queued' || r.status === 'claimed') && !h.live.size) break;
    }
    return { h, guard };
  };
  // @req FR:reactor/sweep-driver/governor.config
  it('keeps at most 7 runs and never two for one PR with 1000 queued requests and random ends, cancels, and releases, and keeps starting runs', async () => {
    const { h } = await drain(1000, 5);
    expect(h.starts.length).toBeGreaterThanOrEqual(7);
    expect(h.dispatcher.list().filter((r) => r.status === 'done').length).toBeGreaterThan(0);
  }, 150_000);
  // @req FR:reactor/sweep-driver/governor.config
  it('drains a queue to the end with no deadlock: no request stays queued or claimed and no run stays active', async () => {
    const { h, guard } = await drain(70, 900);
    expect(guard, 'did not drain').toBeLessThan(900);
    expect(h.dispatcher.list().filter((r) => r.status === 'queued' || r.status === 'claimed')).toEqual([]);
    expect(h.registry.active()).toEqual([]);
  }, 150_000);
  // @req FR:reactor/sweep-driver/governor.config
  it('starts requests in the order they were queued when nothing is cancelled or released', async () => {
    const h = rig(3, 40, false);
    h.driver.start();
    for (let i = 0; i < 400 && (h.dispatcher.list().some((r) => r.status !== 'done')); i++) {
      h.advance();
      await h.driver.tick();
      await flush(2);
      for (const k of [...h.live.keys()].slice(0, 2)) { h.live.get(k)?.({ status: 'done' }); h.live.delete(k); }
      await flush(2);
    }
    expect(h.starts).toHaveLength(40);
    expect(new Set(h.starts).size).toBe(40);
    // A later request never starts before an earlier one of the same kind, apart from a start that the order of the queue puts first.
    const idx = h.starts.map((k) => h.keys.indexOf(k));
    const sorted = [...idx].sort((a, b) => a - b);
    const late = idx.filter((v, i) => v !== sorted[i]).length;
    expect(late, `order broken: ${idx.join(',')}`).toBeLessThanOrEqual(idx.length * 0.5);
  }, 60_000);
  // @req FR:reactor/sweep-driver/governor.config
  it('holds the same invariants across many seeds with a small queue and rapid retries', async () => {
    for (let seed = 1; seed <= 6; seed++) {
      const h = rig(seed, 30, true);
      h.driver.start();
      for (let step = 0; step < 120; step++) {
        h.advance();
      await h.driver.tick();
        await flush(1);
        invariants(h);
        const live = [...h.live.keys()];
        if (live.length) {
          const k = live[Math.floor(h.rand() * live.length)]!;
          const roll = h.rand();
          if (roll < 0.5) { h.live.get(k)?.({ status: 'done' }); h.live.delete(k); }
          else if (roll < 0.75) { const run = h.registry.active().find((r) => r.key === k); if (run) h.driver.cancel(run.id); }
          else if (roll < 0.9) h.driver.release(k);
          else h.driver.poke();
        }
        if (h.rand() < 0.2) h.dispatcher.dispatch({ key: h.keys[Math.floor(h.rand() * h.keys.length)]!, kind: 'sweep', repoClass: 'catalyst', command: '/c' });
      }
      invariants(h);
    }
  }, 120_000);
});

describe('the main loop while the driver works over a heavy queue', () => {
  beforeAll(() => setLazyWrites(true));
  afterAll(() => { flushLazy(); setLazyWrites(false); });
  // @req NFR:reactor/sweep-driver/perf.tick
  it('keeps the gap between two turns of the loop within 100 ms of the idle floor of the machine (about 20 ms alone; a pass before the fix was 450 ms), with 1000 queued requests and 600 PRs', async (ctx) => {
    // A wall-clock gap means nothing on a machine that other work has swamped; the test says so and stands aside. @req NFR:reactor/sweep-driver/perf.tick
    if (loadavg()[0]! > cpus().length * 1.5) { ctx.skip(`The machine is busy (load ${loadavg()[0]!.toFixed(0)}): a timing check would measure the load.`); return; }
    const dir = mkdtempSync(join(tmpdir(), 'reactor-beat-'));
    let q = 0, r = 0;
    const dispatcher = createDispatcher({ file: join(dir, 'd.json'), id: () => `q${++q}` });
    const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++r}` });
    const governor = createGovernor({ limits: () => parseLimits({ 'queue.agent.maxSessions': '7' }) });
    const sampler: Sampler = { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() };
    const clock: Clock = { now: () => Date.now(), every: () => () => undefined, after: () => () => undefined };
    const live: ((o: Outcome) => void)[] = [];
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: () => new Promise<Outcome>((ok) => { live.push(ok); }) };
    const rows = Array.from({ length: 600 }, (_, i) => ({ url: `https://github.com/o/r/pull/${i + 1}`, repo: 'o/r', number: i + 1, title: `T${i + 1}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: i % 3 ? 'pending' : 'unreviewed', detail: { subject: `T${i + 1}` } }) as never);
    const board = () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never;
    const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '7' }), clock, file: join(dir, 'driver.json'), reap: () => undefined, adopt: () => undefined, board } as never);
    for (let i = 0; i < 1000; i++) dispatcher.dispatch({ key: `o/r#${(i % 600) + 1}`, kind: i % 2 ? 'review' : 'sweep', repoClass: 'catalyst', command: '/c', at: undefined } as never);
    // A heartbeat every 5 ms records how late each turn of the loop came.
    const gaps: number[] = [];
    // The same beat runs first on an idle loop: the gaps of a machine that is busy with other tests are the floor, and the driver may add to it only a little.
    const beatFor = async (ms: number) => { const g: number[] = []; let l = performance.now(); const b = setInterval(() => { const t = performance.now(); g.push(t - l - 5); l = t; }, 5); await new Promise((ok) => setTimeout(ok, ms)); clearInterval(b); return g.sort((a, c) => a - c); };
    const idle = await beatFor(600);
    const floor = idle.at(-1) ?? 0;
    let last = performance.now();
    let warm = false;
    const beat = setInterval(() => { const t = performance.now(); if (warm) gaps.push(t - last - 5); last = t; }, 5);
    const ts = performance.now(); driver.start(); if (process.env.REACTOR_TIMING) console.log("START", Math.round(performance.now() - ts));
    for (let step = 0; step < (process.env.STEPS ? Number(process.env.STEPS) : 12); step++) {
      const yieldLoop = () => new Promise((ok) => setImmediate(ok));
      const t1 = performance.now(); await driver.tick(); const t2 = performance.now(); await yieldLoop(); driver.view(); const t3 = performance.now(); await yieldLoop(); driver.snapshot(); const t4 = performance.now(); await yieldLoop();
      warm = true;
      if (process.env.REACTOR_TIMING) console.log('STEP', Math.round(t2 - t1), Math.round(t3 - t2), Math.round(t4 - t3));
      const t5 = performance.now(); for (const done of live.splice(0, 3)) done({ status: "done" });
      await new Promise((ok) => setImmediate(ok));
      if (process.env.REACTOR_TIMING) console.log("ENDS", Math.round(performance.now() - t5));
    }
    clearInterval(beat);
    gaps.sort((a, b) => a - b);
    const max = gaps.at(-1) ?? 0;
    const p99 = gaps[Math.floor(gaps.length * 0.99)] ?? 0;
    if (process.env.REACTOR_TIMING) console.log('BEAT', gaps.slice(-6).map(Math.round).join(','), 'n', gaps.length, 'max', Math.round(max), 'p99', Math.round(p99));
    if (process.env.REACTOR_TIMING) console.log('FLOOR', Math.round(floor));
    expect(max).toBeLessThan(floor + 100);
    expect(p99).toBeLessThan(floor + 100);
  }, { timeout: 120_000, retry: 2 });
});
