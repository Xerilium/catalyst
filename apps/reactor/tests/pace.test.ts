import { describe, expect, it } from 'vitest';
import { drainMin, paceOf, quickCap } from '../src/host/driver/pace';
import type { Run } from '../src/host/driver/types';

const run = (kind: Run['kind'], min: number, status: Run['status'] = 'done'): Run => ({ id: `r${Math.random()}`, key: 'o/r#1', kind, backend: 'cli', startedAt: '2026-12-24T10:00:00.000Z', endedAt: new Date(Date.parse('2026-12-24T10:00:00.000Z') + min * 60_000).toISOString(), status, servers: 0, attempt: 1 });

// @req FR:reactor/sweep-driver/pace.drain
describe('the pace of recent runs', () => {
  it('reads the median and the 90th percentile of runs that ended well, so a hung run does not move the median', () => {
    const runs = [...[2, 3, 3, 3, 4, 4, 5, 5, 6].map((m) => run('update-status', m)), run('update-status', 270), run('update-status', 1, 'failed')];
    const p = paceOf(runs, 'check');
    expect(p.samples).toBe(10);
    expect(p.p50Min).toBe(4);
    expect(p.p90Min).toBe(270);
  });
  it('uses a default with fewer than 5 runs, and keeps checks and AI runs apart', () => {
    expect(paceOf([run('update-status', 2)], 'check')).toMatchObject({ p50Min: 3, samples: 1 });
    const ai = Array.from({ length: 6 }, () => run('sweep', 20));
    expect(paceOf(ai, 'ai').p50Min).toBe(20);
    expect(paceOf(ai, 'check').samples).toBe(0);
  });
  it('estimates the minutes to clear the queue from each lane, the slower lane counting', () => {
    const p = { p50Min: 3, p90Min: 6, samples: 9 };
    expect(drainMin({ checks: 70, ai: 0, checkSlots: 6, aiSlots: 4, checkPace: p, aiPace: p })).toBe(35);
    expect(drainMin({ checks: 0, ai: 0, checkSlots: 6, aiSlots: 4, checkPace: p, aiPace: p })).toBe(0);
    expect(drainMin({ checks: 6, ai: 8, checkSlots: 6, aiSlots: 2, checkPace: p, aiPace: { p50Min: 10, p90Min: 20, samples: 9 } })).toBe(40);
  });
});

// @req FR:reactor/sweep-driver/quick.cap
describe('the places for actions with no AI', () => {
  const o = { pressure: 0.2, nearRatio: 0.85, drainMin: 10, periodMin: 30 };
  it('is 6 by default, 12 while the queue outlasts the sweep period, and the setting as the ceiling', () => {
    expect(quickCap(o)).toBe(6);
    expect(quickCap({ ...o, drainMin: 90 })).toBe(12);
    expect(quickCap({ ...o, drainMin: 90, setting: '4' })).toBe(4);
    expect(quickCap({ ...o, setting: '13' })).toBe(6);
    expect(quickCap({ ...o, setting: 'x' })).toBe(6);
  });
  it('halves the places near the CPU or memory limit, and leaves one at it', () => {
    expect(quickCap({ ...o, pressure: 0.9 })).toBe(3);
    expect(quickCap({ ...o, pressure: 0.9, setting: '1' })).toBe(1);
    expect(quickCap({ ...o, pressure: 1.2, drainMin: 90 })).toBe(1);
  });
});
