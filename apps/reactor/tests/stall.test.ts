import { describe, expect, it } from 'vitest';
import { watchStalls } from '../src/host/stall';

describe('the main loop stall watch', () => {
  // @req NFR:reactor/sweep-driver/perf.stall
  it('logs each stall over 200 ms with its length, and nothing for a short one', () => {
    let t = 0;
    let tick: () => void = () => undefined;
    const logged: [string, Record<string, unknown>][] = [];
    const stop = watchStalls({ write: (e, f) => { logged.push([e, f]); } }, { now: () => t, every: (fn) => { tick = fn; return () => undefined; }, step: 50 });
    t = 60; tick();
    expect(logged).toEqual([]);
    t = 60 + 50 + 640; tick();
    expect(logged).toEqual([['host.stall', { ms: 640 }]]);
    t += 50; tick();
    expect(logged).toHaveLength(1);
    stop();
  });
  // @req NFR:reactor/sweep-driver/perf.stall
  it('logs a sleep of the computer as a wake, not as a stall, and goes on counting after it', () => {
    let t = 0;
    let tick: () => void = () => undefined;
    const logged: [string, Record<string, unknown>][] = [];
    watchStalls({ write: (e, f) => { logged.push([e, f]); } }, { now: () => t, every: (fn) => { tick = fn; return () => undefined; }, step: 50 });
    t = 8 * 3_600_000; tick();
    expect(logged.map((l) => l[0])).toEqual(['host.wake']);
    t += 50 + 400; tick();
    expect(logged.map((l) => l[0])).toEqual(['host.wake', 'host.stall']);
  });
  // @req NFR:reactor/sweep-driver/perf.stall
  it('reads a loop clock that the time of day does not move', () => {
    const real = Date.now;
    const logged: string[] = [];
    let tick: () => void = () => undefined;
    watchStalls({ write: (e) => { logged.push(e); } }, { every: (fn) => { tick = fn; return () => undefined; }, step: 50 });
    try { Date.now = () => real() + 86_400_000; tick(); } finally { Date.now = real; }
    expect(logged).toEqual([]);
  });
});
