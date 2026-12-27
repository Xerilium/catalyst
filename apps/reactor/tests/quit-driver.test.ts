import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flushLazy, setLazyWrites } from '../src/host/atomic';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, SweepExecutor } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler } from '../src/host/driver/sampler';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('the stop of the driver at quit with 7 sessions running', () => {
  // The host writes its state lazily in production, so the test does too.
  beforeAll(() => setLazyWrites(true));
  afterAll(() => { flushLazy(); setLazyWrites(false); });

  // @req NFR:reactor/sweep-driver/perf.quit
  it('lets all 7 go, keeps them active for the next start, and has stopped and saved within half a second', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-quit-'));
    let q = 0, r = 0;
    const dispatcher = createDispatcher({ file: join(dir, 'd.json'), id: () => `q${++q}` });
    const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++r}` });
    const governor = createGovernor({ limits: () => parseLimits({ 'queue.agent.maxSessions': '7' }) });
    const sampler: Sampler = { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() };
    const clock: Clock = { now: () => Date.now(), every: () => () => undefined, after: () => () => undefined };
    let started = 0;
    // A run that is let go at shutdown ends its handle at once and says it keeps working, as the detached runner does.
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (_w, ctx) => { started++; return new Promise<Outcome>((ok) => { ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled', detached: true }), { once: true }); }); } };
    const rows = Array.from({ length: 50 }, (_, i) => ({ url: `https://github.com/o/r/pull/${i + 1}`, repo: 'o/r', number: i + 1, title: `T${i + 1}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'pending', detail: { subject: `T${i + 1}` } }) as never);
    const board = () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never;
    const driver = createDriver({ executors: [ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '7' }), clock, file: join(dir, 'driver.json'), reap: () => undefined, adopt: () => undefined, board } as never);
    for (let i = 0; i < 20; i++) dispatcher.dispatch({ key: `o/r#${i + 1}`, kind: 'sweep', repoClass: 'catalyst', command: '/c', at: undefined } as never);
    driver.start();
    await driver.tick();
    for (let i = 0; i < 6; i++) await tick();
    expect(started).toBe(7);
    const t0 = performance.now();
    await driver.stop();
    flushLazy();
    const ms = performance.now() - t0;
    if (process.env.REACTOR_TIMING) console.log('QUITSTOP', Math.round(ms));
    expect(ms).toBeLessThan(500);
    expect(registry.active().length).toBe(7);
    expect(started).toBe(7);
  });
});
