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
});
