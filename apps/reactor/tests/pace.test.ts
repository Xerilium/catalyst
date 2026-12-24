import { describe, expect, it } from 'vitest';
import { drainMin, paceOf, phaseSummary, quickPlan } from '../src/host/driver/pace';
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
// @req FR:reactor/sweep-driver/quick.cap.view
describe('the places for actions with no AI', () => {
  const o = { cpu: 0.2, mem: 0.3, nearRatio: 0.85, drainMin: 10, periodMin: 30 };
  it('is 3 while the queue clears within the sweep period, and grows to the ceiling only while it outlasts it, with the reason', () => {
    expect(quickPlan(o)).toMatchObject({ effective: 3, base: 3, ceiling: 12, auto: true, reason: { code: 'base', drainMin: 10, periodMin: 30, cpuPct: 20, memPct: 30 } });
    expect(quickPlan({ ...o, drainMin: 90 })).toMatchObject({ effective: 12, reason: { code: 'backlog', drainMin: 90 } });
    expect(quickPlan({ ...o, drainMin: 90, setting: '5' })).toMatchObject({ effective: 5, ceiling: 5 });
    expect(quickPlan({ ...o, drainMin: 90, setting: '1' })).toMatchObject({ effective: 1, base: 1 });
    expect(quickPlan({ ...o, setting: '5' }).effective).toBe(3);
    expect(quickPlan({ ...o, drainMin: 90, setting: '13' }).effective).toBe(12);
  });
  it('returns to 3 near the CPU or memory limit or with a low quota, names the cause, and leaves one at the limit', () => {
    expect(quickPlan({ ...o, drainMin: 90, cpu: 0.9 })).toMatchObject({ effective: 3, reason: { code: 'cpu-high', cpuPct: 90 } });
    expect(quickPlan({ ...o, drainMin: 90, mem: 0.9 })).toMatchObject({ effective: 3, reason: { code: 'mem-high' } });
    expect(quickPlan({ ...o, drainMin: 90, rateLow: true, quotaRemaining: 40 })).toMatchObject({ effective: 3, reason: { code: 'quota-low', quotaRemaining: 40 } });
    expect(quickPlan({ ...o, drainMin: 90, cpu: 1.2 })).toMatchObject({ effective: 1, reason: { code: 'cpu-high' } });
  });
  it('uses the set number as is when the owner turns Auto off, and lowers it to one only at a CPU or memory limit', () => {
    expect(quickPlan({ ...o, auto: false, setting: '7' })).toMatchObject({ effective: 7, base: 7, ceiling: 7, auto: false, reason: { code: 'fixed' } });
    expect(quickPlan({ ...o, auto: false })).toMatchObject({ effective: 3, ceiling: 3 });
    expect(quickPlan({ ...o, auto: false, setting: '7', drainMin: 90, rateLow: true }).effective).toBe(7);
    expect(quickPlan({ ...o, auto: false, setting: '7', mem: 1 }).effective).toBe(1);
  });
});

// @req FR:reactor/sweep-driver/run.phases
describe('the time of each phase of a run', () => {
  it('summarizes the median of each phase in seconds, for status updates and AI runs apart', () => {
    const r = (kind: Run['kind'], phases: Record<string, number>): Run => ({ ...run(kind, 1), phases });
    const runs = [r('update-status', { prepare: 4000, install: 20000, run: 60000 }), r('update-status', { prepare: 6000, install: 40000, run: 90000 }), r('update-status', { prepare: 5000, install: 30000, run: 70000 }), r('sweep', { run: 600000 })];
    expect(phaseSummary(runs)).toEqual({ check: { prepare: 5, install: 30, run: 70 }, ai: { run: 600 } });
  });
});
