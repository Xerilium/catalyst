import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, SweepExecutor, Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler } from '../src/host/driver/sampler';

const idle: Clock = { now: () => 0, every: () => () => undefined, after: () => () => undefined };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i++) await tick(); };

/** A host over the files in one folder: the test builds a second one over the same folder to model a restart. */
const host = (dir: string, executor: SweepExecutor, ids: { q: () => string; r: () => string }) => {
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 18, 10, 0, 0)), id: ids.q });
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: ids.r });
  const governor = createGovernor({ limits: () => parseLimits({}) });
  const sampler: Sampler = { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() };
  const reaped: number[][] = [];
  const driver = createDriver({ executors: [executor], dispatcher, comments: { list: () => [], consume: () => undefined }, registry, governor, sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: idle, file: join(dir, 'driver.json'), reap: (p) => reaped.push(p), adopt: () => undefined });
  return { dispatcher, registry, driver, reaped };
};
const seq = (p: string) => { let n = 0; return () => `${p}${++n}`; };

describe('a host that dies in the middle of a run', () => {
  // @req FR:reactor/sweep-driver/run.survive
  it('leaves one run failed, gives its request back once, and starts exactly one run for it at the next start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-crash-'));
    // The first host starts a run and is dropped with no stop, no flush of its own, and no cleanup: a kill.
    const stuck: SweepExecutor = { name: 'ui', canRun: () => true, run: () => new Promise<Outcome>(() => undefined) };
    const a = host(dir, stuck, { q: seq('q'), r: seq('run') });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.driver.start();
    await a.driver.tick();
    await flush();
    expect(a.registry.active()).toHaveLength(1);
    a.registry.flush?.();
    const started: string[] = [];
    const ok: SweepExecutor = { name: 'ui', canRun: () => true, run: async (w: Work) => { started.push(w.key); return { status: 'done' }; } };
    const b = host(dir, ok, { q: seq('q2-'), r: seq('run2-') });
    b.driver.start();
    expect(b.registry.list().map((r) => [r.id, r.status])).toEqual([['run1', 'failed']]);
    expect(b.dispatcher.list().map((r) => [r.key, r.status])).toEqual([['o/r#5', 'queued']]);
    await b.driver.tick();
    await flush();
    await b.driver.tick();
    await flush();
    expect(started).toEqual(['o/r#5']);
    expect(b.registry.list().filter((r) => r.key === 'o/r#5' && r.status === 'done')).toHaveLength(1);
    expect(b.registry.active()).toEqual([]);
    expect(b.dispatcher.list().map((r) => r.status)).toEqual(['done']);
  });
  // @req FR:reactor/sweep-driver/registry.persist
  it('starts with no runs and no driver state when a file was cut in the middle of a write, and keeps the queued requests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-crash-'));
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: async () => ({ status: 'done' }) };
    const a = host(dir, ex, { q: seq('q'), r: seq('run') });
    a.dispatcher.dispatch({ key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/c sweep' });
    a.dispatcher.dispatch({ key: 'o/r#6', kind: 'review', repoClass: 'other', command: '/c review' });
    a.registry.start({ key: 'o/r#7', kind: 'sweep', backend: 'cli' });
    a.registry.flush?.();
    writeFileSync(join(dir, 'runs.json'), readFileSync(join(dir, 'runs.json'), 'utf8').slice(0, 25));
    writeFileSync(join(dir, 'driver.json'), '{"paused":tr');
    const b = host(dir, ex, { q: seq('q'), r: seq('run') });
    expect(() => b.driver.start()).not.toThrow();
    expect(b.registry.list()).toEqual([]);
    expect(b.dispatcher.list().map((r) => [r.key, r.status])).toEqual([['o/r#5', 'queued'], ['o/r#6', 'queued']]);
    await b.driver.tick();
    await flush();
    expect(b.dispatcher.list().filter((r) => r.status === 'queued')).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/registry.persist
  it('ignores a run row of a wrong shape, a temp file of a cut write, and an empty file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-crash-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'runs.json'), JSON.stringify({ v: 1, runs: [null, 5, { id: 'x' }, { id: 'ok', key: 'o/r#1', kind: 'sweep', backend: 'cli', startedAt: '2026-12-18T10:00:00Z', status: 'done', servers: 0, attempt: 1 }] }));
    writeFileSync(join(dir, 'runs.json.tmp'), '{"v":1,"runs":[');
    expect(createRegistry({ file: join(dir, 'runs.json') }).list().map((r) => r.id)).toEqual(['ok']);
    writeFileSync(join(dir, 'runs.json'), '');
    expect(createRegistry({ file: join(dir, 'runs.json') }).list()).toEqual([]);
  });
});
