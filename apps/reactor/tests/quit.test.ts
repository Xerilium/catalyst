import { describe, expect, it } from 'vitest';
import { quitGuard, QUIT_WAIT_MS } from '../electron/quit';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

describe('quit guard', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit
  it('holds the first quit until the driver stopped and the host closed, then quits once', async () => {
    const order: string[] = [];
    let done: () => void = () => undefined;
    const on = quitGuard({ stop: () => new Promise<void>((r) => { order.push('stop'); done = r; }), close: async () => { order.push('close'); }, quit: () => order.push('quit'), timer: () => undefined });
    let held = 0;
    const e = { preventDefault: () => { held++; } };
    on(e);
    on(e);
    expect(held).toBe(2);
    await flush();
    expect(order).toEqual(['stop']);
    done();
    await flush();
    expect(order).toEqual(['stop', 'close', 'quit']);
    on(e);
    expect(held).toBe(2);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit
  it('quits after 8 seconds when a run will not stop', async () => {
    const order: string[] = [];
    let fire: () => void = () => undefined;
    let waited = 0;
    const on = quitGuard({ stop: () => new Promise<void>(() => undefined), close: async () => { order.push('close'); }, quit: () => order.push('quit'), timer: (fn, ms) => { waited = ms; fire = fn; } });
    on({ preventDefault: () => undefined });
    expect(waited).toBe(QUIT_WAIT_MS);
    expect(QUIT_WAIT_MS).toBe(8000);
    fire();
    await flush();
    expect(order).toEqual(['close', 'quit']);
  });
});
