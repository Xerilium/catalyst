import { describe, expect, it } from 'vitest';
import { quitAsk, quitGuard, QUIT_WAIT_MS } from '../electron/quit';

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

describe('quit with active runs', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit.ask
  it('asks first when runs are active, keeps the app open on Cancel, and stops them on Quit and stop', async () => {
    const order: string[] = [];
    const asked: number[] = [];
    let answer = false;
    const on = quitGuard({ stop: async () => { order.push('stop'); }, close: async () => { order.push('close'); }, quit: () => order.push('quit'), active: () => 2, ask: async (n) => { asked.push(n); return answer; }, timer: () => undefined });
    let held = 0;
    const e = { preventDefault: () => { held++; } };
    on(e);
    on(e);
    await flush();
    expect(asked).toEqual([2]);
    expect(held).toBe(2);
    expect(order).toEqual([]);
    answer = true;
    on(e);
    await flush();
    expect(asked).toEqual([2, 2]);
    expect(order).toEqual(['stop', 'close', 'quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.ask
  it('quits with no question when no run is active', async () => {
    const asked: number[] = [];
    const order: string[] = [];
    const on = quitGuard({ stop: async () => undefined, close: async () => undefined, quit: () => order.push('quit'), active: () => 0, ask: async (n) => { asked.push(n); return true; }, timer: () => undefined });
    on({ preventDefault: () => undefined });
    await flush();
    expect(asked).toEqual([]);
    expect(order).toEqual(['quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.ask
  it('says how many runs are active in the native check', () => {
    expect(quitAsk(2)).toEqual({ message: '2 runs are active. They keep working after you quit, and Reactor picks them up when it opens again.', detail: 'Quit when done starts no new run, lets the running ones and the sweep finish, then quits. It never stops a run.', confirm: 'Quit', whenDone: 'Quit when done', cancel: 'Cancel' });
    expect(quitAsk(1).message).toBe('1 run is active. It keeps working after you quit, and Reactor picks it up when it opens again.');
  });
});

describe('quit when done', () => {
  const rig = (choices: ('quit' | 'when-done' | 'cancel')[]) => {
    const order: string[] = [];
    const timers: (() => void)[] = [];
    let left = 2;
    const asked: number[] = [];
    const on = quitGuard({
      stop: async () => { order.push('stop'); }, close: async () => { order.push('close'); }, quit: () => order.push('quit'),
      active: () => left, busy: () => left, ask: async (n) => { asked.push(n); return choices.shift() ?? 'cancel'; },
      drain: (v) => order.push(v ? 'drain' : 'undrain'), timer: (fn) => { timers.push(fn); },
    });
    const e = { preventDefault: () => undefined };
    return { order, timers, asked, on, e, finish: () => { left = 0; } };
  };
  // @req FR:reactor/sweep-driver/run.stop.quit.done
  it('starts no new run, waits until no run is left, then quits, and never stops a run before then', async () => {
    const r = rig(['when-done']);
    r.on(r.e);
    await flush();
    expect(r.order).toEqual(['drain']);
    // The runs go on: each look finds work left, and nothing stops.
    r.timers.shift()!();
    await flush();
    expect(r.order).toEqual(['drain']);
    r.finish();
    r.timers.shift()!();
    await flush();
    expect(r.order).toEqual(['drain', 'undrain', 'stop', 'close', 'quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.done
  it('asks again on a second quit: Cancel starts runs again, and Quit goes at once', async () => {
    const a = rig(['when-done', 'cancel']);
    a.on(a.e);
    await flush();
    a.on(a.e);
    await flush();
    expect(a.order).toEqual(['drain', 'undrain']);
    // The wait ended with the cancel: a late look does nothing.
    a.timers.shift()!();
    await flush();
    expect(a.order).toEqual(['drain', 'undrain']);
    const b = rig(['when-done', 'quit']);
    b.on(b.e);
    await flush();
    b.on(b.e);
    await flush();
    expect(b.order).toEqual(['drain', 'undrain', 'stop', 'close', 'quit']);
  });
});
