import { describe, expect, it } from 'vitest';
import { limiters } from '../src/host/driver/limiters';
import { phaseStats } from '../src/host/driver/phases';

const o = { starveMs: 4 * 3_600_000, backoffMs: 30_000, resolves: 3, botWaitMs: 600_000, resolveRestMs: 1_800_000, statusLimitMs: 600_000, checkFreshMs: 6 * 3_600_000, updateReview: 2 };

// @req FR:reactor/sweep-driver/monitor.limiters
describe('the limiters', () => {
  it('gives every limit a value and a reason of a sentence, and marks the ones that follow the machine', () => {
    const l = limiters(o);
    for (const x of l) { expect(x.value, x.id).toBeTruthy(); expect(x.why.length, x.id).toBeGreaterThan(30); expect(x.why, x.id).toMatch(/\.$/); }
    expect(new Set(l.map((x) => x.id)).size).toBe(l.length);
    expect(l.find((x) => x.id === 'auto.cooldown')!.value).toBe('1 per 60 min');
    expect(l.filter((x) => x.dynamic).map((x) => x.id)).toEqual(['governor.hold', 'quick.slots', 'github.budget']);
  });
});

// @req FR:reactor/sweep-driver/monitor.phases
describe('the phase times', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const run = (kind: string, ago: number, phases: Record<string, number>) => ({ kind, endedAt: new Date(now - ago).toISOString(), phases });
  it('gives the median and the 90th percentile of the last day, names the run phase by kind, and drops older runs', () => {
    const runs = [
      ...[10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((s) => run('sweep', 3_600_000, { prepare: s * 1000, install: s * 2000, run: s * 10_000 })),
      run('update-status', 3_600_000, { run: 5000 }),
      run('sweep', 30 * 3_600_000, { install: 999_000 }),
    ];
    const s = phaseStats(runs, now);
    expect(s.map((x) => x.phase)).toEqual(['checkout', 'install', 'agent', 'status']);
    expect(s.find((x) => x.phase === 'install')).toMatchObject({ runs: 10, p50Sec: 120, p90Sec: 200 });
    expect(s.find((x) => x.phase === 'status')).toMatchObject({ runs: 1, p50Sec: 5 });
  });
});
