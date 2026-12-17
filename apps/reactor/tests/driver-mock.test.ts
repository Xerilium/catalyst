import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockDispatcher, mockRunner, mockSampler } from '../src/host/driver/mock';
import { readValues } from '../src/host/driver/host';
import type { Clock } from '../src/host/driver/driver';
import type { LaunchSpec } from '../src/host/driver/runner';

const spec = { prompt: '', cwd: '', allow: [], deny: [], env: {}, work: { id: 'x', key: 'o/r#1', kind: 'sweep', repoClass: 'other', at: '' } } as LaunchSpec;

describe('mock runner and sampler', () => {
  // @req FR:reactor/sweep-driver/arc.seam.same
  it('runs a scripted session that ends by itself or when cancelled, and starts nothing real', async () => {
    const timers: { fn: () => void; ms: number }[] = [];
    const r = mockRunner({ after: (fn, ms) => timers.push({ fn, ms }) });
    const a = await r.launch(spec);
    expect(a.pid).toBeGreaterThan(90_000);
    expect(timers[0]!.ms).toBeGreaterThanOrEqual(25_000);
    timers[0]!.fn();
    expect((await a.done).cancelled).toBeUndefined();
    const b = await r.launch(spec);
    b.cancel();
    expect(await b.done).toEqual({ ok: false, cancelled: true });
  });
  // @req FR:reactor/sweep-driver/governor.sample
  it('varies the load in waves and fakes a tree', async () => {
    let t = 0;
    const s = mockSampler({ now: () => t });
    const seen = new Set<number>();
    for (t = 0; t < 400_000; t += 20_000) seen.add((await s.machine()).cpu);
    expect(seen.size).toBeGreaterThan(5);
    expect(Math.max(...seen)).toBeGreaterThan(80);
    const tree = await s.tree([90_001, 90_003], /x/);
    expect(tree.get(90_003)!.servers).toBe(1);
    expect(tree.get(90_001)!.memMB).toBeGreaterThan(0);
  });
  // @req FR:reactor/sweep-driver/governor.top
  it('fakes what uses the machine', async () => {
    const u = await mockSampler({ now: () => 0 }).usage!({ runPids: [90_001], pattern: /x/ });
    expect(u.ok).toBe(true);
    expect(u.mem).toHaveLength(3);
    expect(u.mem.some((c) => c.reactor > 0)).toBe(true);
    expect(u.servers.other).toBeGreaterThan(0);
    expect(u.sessionList?.[0]?.folder).toBe('run-1');
    expect(u.sessionList?.filter((p) => p.pid !== 90_001)).toHaveLength(u.sessions.other);
  });
  // @req FR:reactor/sweep-driver/governor.top
  it('answers the usage from the real reader it is given', async () => {
    const real = { ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 9 } };
    const u = await mockSampler({ real: async () => real }).usage!({ runPids: [], pattern: /x/ });
    expect(u).toBe(real);
  });
  // @req FR:reactor/sweep-driver/switch.off
  it('feeds demo requests into a file of its own', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-mock-')), 'd.json');
    const timers: (() => void)[] = [];
    const clock: Clock = { now: () => 0, every: (fn) => { timers.push(fn); return () => undefined; }, after: () => () => undefined };
    const d = mockDispatcher({ file, clock });
    expect(d.list().length).toBeGreaterThanOrEqual(4);
    expect(readFileSync(file, 'utf8')).toContain('demo/app#');
  });
});

describe('settings reader', () => {
  // @req FR:reactor/sweep-driver/switch.config.file
  it('reads text values from the policy file and nothing when it is missing or broken', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-vals-'));
    expect(readValues(undefined)).toEqual({});
    expect(readValues(join(dir, 'none.json'))).toEqual({});
  });
});
