import { describe, expect, it } from 'vitest';
import { QUIT_FAST_MS, DRAIN_CAP_MS, TYPING_SCRIPT, isOwnerInput, quitAsk, quitGuard, QUIT_WAIT_MS } from '../electron/quit';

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
  it('quits within 3 seconds when a run will not stop', async () => {
    const order: string[] = [];
    let fire: () => void = () => undefined;
    let waited = 0;
    const on = quitGuard({ stop: () => new Promise<void>(() => undefined), close: async () => { order.push('close'); }, quit: () => order.push('quit'), active: () => 1, timer: (fn, ms) => { waited = ms; fire = fn; } });
    on({ preventDefault: () => undefined });
    await flush();
    expect(waited).toBe(QUIT_WAIT_MS);
    expect(QUIT_WAIT_MS).toBeLessThan(3000);
    fire();
    await flush();
    expect(order).toEqual(['close', 'quit']);
  });
});

describe('quit with no run', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit.fast
  it('waits at most one second for the work of the app itself, so the quit never looks frozen', async () => {
    const order: string[] = [];
    let fire: () => void = () => undefined;
    let waited = 0;
    const on = quitGuard({ stop: () => new Promise<void>(() => undefined), close: async () => { order.push('close'); }, quit: () => order.push('quit'), active: () => 0, timer: (fn, ms) => { waited = ms; fire = fn; } });
    on({ preventDefault: () => undefined });
    expect(waited).toBe(QUIT_FAST_MS);
    expect(QUIT_FAST_MS).toBeLessThanOrEqual(1000);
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
    expect(r.order).toEqual(['drain', 'stop', 'close', 'quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.cap
  it('quits after five minutes of waiting though runs are left, since they go on and the next start takes them back', async () => {
    const order: string[] = [];
    const timers: (() => void)[] = [];
    let t = 0;
    const on = quitGuard({ stop: async () => { order.push('stop'); }, close: async () => { order.push('close'); }, quit: () => order.push('quit'), active: () => 2, busy: () => 2, ask: async () => 'when-done', drain: (v) => order.push(v ? 'drain' : 'undrain'), timer: (fn) => { timers.push(fn); }, now: () => t });
    on({ preventDefault: () => undefined });
    await flush();
    t = DRAIN_CAP_MS - 1000;
    timers.shift()!();
    await flush();
    expect(order).toEqual(['drain']);
    t = DRAIN_CAP_MS;
    timers.shift()!();
    await flush();
    expect(order).toEqual(['drain', 'stop', 'close', 'quit']);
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
    expect(b.order).toEqual(['drain', 'stop', 'close', 'quit']);
  });
});

describe('quit when done: the end of the runs', () => {
  /** A fake clock: timers fire in order of their time, and `idle` is set by the test. */
  const rig = (choices: ('quit' | 'when-done' | 'cancel')[] = ['when-done']) => {
    const order: string[] = [];
    const shown: (string)[] = [];
    let t = 0;
    let idle = 120_000;
    let typed = false;
    let left = 1;
    const timers: { at: number; fn: () => void }[] = [];
    const on = quitGuard({
      stop: async () => { order.push('stop'); }, close: async () => { order.push('close'); }, quit: () => order.push('quit'), closing: () => order.push('closing'),
      active: () => left, busy: () => left, ask: async () => choices.shift() ?? 'cancel', drain: (v) => order.push(v ? 'drain' : 'undrain'),
      idleMs: () => idle, typing: async () => typed, announce: (s) => shown.push(s ? (s.stage === 'wait' ? 'wait' : `count ${s.left}`) : 'clear'),
      now: () => t, timer: (fn, ms) => { timers.push({ at: t + ms, fn }); },
    });
    const advance = async (ms: number) => {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        t = next.at;
        next.fn();
        await flush();
      }
      t = end;
      await flush();
    };
    return { order, shown, on, advance, set: { idle: (n: number) => { idle = n; }, typed: (b: boolean) => { typed = b; }, done: () => { left = 0; } }, e: { preventDefault: () => undefined } };
  };
  // @req FR:reactor/sweep-driver/run.stop.quit.settle
  it('counts 10 to 1 and quits at 0 when the owner was idle, never before', async () => {
    const r = rig();
    r.on(r.e);
    await flush();
    r.set.done();
    await r.advance(2000);
    expect(r.shown).toEqual(['count 10']);
    await r.advance(8000);
    expect(r.shown.slice(-1)).toEqual(['count 2']);
    expect(r.order).not.toContain('quit');
    await r.advance(1000);
    expect(r.shown.slice(-1)).toEqual(['count 1']);
    expect(r.order).not.toContain('quit');
    await r.advance(1000);
    expect(r.shown.slice(-2)).toEqual(['count 1', 'clear']);
    await flush();
    expect(r.order).toEqual(['drain', 'stop', 'close', 'closing', 'quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.settle
  it('waits while the owner types, looks again every 5 seconds, and starts the countdown once the keyboard was idle for 10 seconds', async () => {
    const r = rig();
    r.set.idle(5_000);
    r.on(r.e);
    await flush();
    r.set.done();
    await r.advance(2000);
    expect(r.shown).toEqual(['wait']);
    // Typing goes on: the wait stays, with a look every 5 seconds.
    r.set.idle(2_000);
    await r.advance(5_000);
    expect(r.shown).toEqual(['wait', 'wait']);
    expect(r.order).toEqual(['drain']);
    r.set.idle(11_000);
    await r.advance(5_000);
    expect(r.shown.slice(-2)).toEqual(['wait', 'count 10']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.settle
  it('rewinds the countdown to the wait on any input', async () => {
    const r = rig();
    r.on(r.e);
    await flush();
    r.set.done();
    await r.advance(2000);
    await r.advance(3000);
    expect(r.shown.slice(-1)).toEqual(['count 7']);
    r.set.idle(200);
    await r.advance(1000);
    expect(r.shown.slice(-1)).toEqual(['wait']);
    expect(r.order).not.toContain('quit');
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.typing
  it('never quits while a text field holds input that is not sent', async () => {
    const r = rig();
    r.set.typed(true);
    r.on(r.e);
    await flush();
    r.set.done();
    await r.advance(2000);
    expect(r.shown).toEqual(['wait']);
    await r.advance(300_000);
    expect(r.order).toEqual(['drain']);
    r.set.typed(false);
    await r.advance(5_000);
    expect(r.shown.slice(-1)).toEqual(['count 10']);
    // It starts typing again in the countdown: back to the wait.
    r.set.typed(true);
    await r.advance(1000);
    expect(r.shown.slice(-1)).toEqual(['wait']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.actions
  it('Cancel keeps the app open and clears the drain, Quit goes at once, and Wait 1 min looks again a minute later', async () => {
    const a = rig();
    a.on(a.e);
    await flush();
    a.set.done();
    await a.advance(2000);
    a.on.act('cancel');
    expect(a.order).toEqual(['drain', 'undrain']);
    expect(a.shown.slice(-1)).toEqual(['clear']);
    await a.advance(120_000);
    expect(a.order).not.toContain('quit');
    const b = rig();
    b.on(b.e);
    await flush();
    b.set.done();
    await b.advance(2000);
    b.on.act('now');
    await flush();
    expect(b.order).toEqual(['drain', 'stop', 'close', 'closing', 'quit']);
    const c = rig();
    c.on(c.e);
    await flush();
    c.set.done();
    await c.advance(2000);
    await c.advance(2000);
    c.on.act('snooze');
    expect(c.shown.slice(-1)).toEqual(['clear']);
    await c.advance(59_000);
    expect(c.shown.slice(-1)).toEqual(['clear']);
    await c.advance(1000);
    expect(c.shown.slice(-1)).toEqual(['count 10']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.actions
  it('Cancel of the banner while the runs go on keeps the app open, and the app never quits when they end', async () => {
    const r = rig();
    r.on(r.e);
    await flush();
    r.on.act('cancel');
    expect(r.order).toEqual(['drain', 'undrain']);
    r.set.done();
    await r.advance(10_000);
    expect(r.order).toEqual(['drain', 'undrain']);
    expect(r.shown).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.actions
  it('a second quit while the app waits asks again, and Quit goes at once', async () => {
    const r = rig(['when-done', 'quit']);
    r.on(r.e);
    await flush();
    r.set.done();
    await r.advance(2000);
    r.on(r.e);
    await flush();
    expect(r.order).toEqual(['drain', 'stop', 'close', 'closing', 'quit']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.window
  it('tells the shell that the window may close only right before the final quit', async () => {
    const r = rig();
    r.on(r.e);
    await flush();
    expect(r.order).toEqual(['drain']);
    r.set.done();
    await r.advance(2000);
    expect(r.order).not.toContain('closing');
  });
});

describe('input and typing checks', () => {
  const typing = (active: object | null) => new Function('document', `return ${TYPING_SCRIPT}`)({ activeElement: active }) as boolean;
  // @req FR:reactor/sweep-driver/run.stop.quit.typing
  it('finds a focused text field with input, and nothing else', () => {
    expect(typing({ tagName: 'TEXTAREA', value: 'Fix the title' })).toBe(true);
    expect(typing({ tagName: 'INPUT', type: 'search', value: 'abc' })).toBe(true);
    expect(typing({ tagName: 'DIV', isContentEditable: true, textContent: 'note' })).toBe(true);
    expect(typing({ tagName: 'TEXTAREA', value: '  ' })).toBe(false);
    expect(typing({ tagName: 'INPUT', type: 'checkbox', value: 'on' })).toBe(false);
    expect(typing({ tagName: 'BUTTON' })).toBe(false);
    expect(typing(null)).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.settle
  it('counts only keyboard input as the owner at work: never a click, a pointer move, a scroll, a touch, or a gesture', () => {
    for (const t of ['keyDown', 'keyUp', 'rawKeyDown', 'char']) expect(isOwnerInput(t)).toBe(true);
    for (const t of ['mouseDown', 'mouseUp', 'mouseMove', 'mouseWheel', 'touchStart', 'gestureScrollBegin', 'pointerDown', 'undefined']) expect(isOwnerInput(t)).toBe(false);
  });
});

describe('quit when done: the choice starts the count', () => {
  const rig = (busy: () => number) => {
    const order: string[] = [];
    const shown: string[] = [];
    const timers: { ms: number; fn: () => void }[] = [];
    let idle = 0;
    const on = quitGuard({
      stop: async () => { order.push('stop'); }, close: async () => { order.push('close'); }, quit: () => order.push('quit'), closing: () => undefined,
      active: () => 1, busy, ask: async () => 'when-done', drain: (v) => order.push(v ? 'drain' : 'undrain'), chosen: () => { order.push('chosen'); idle = 120_000; },
      idleMs: () => idle, typing: async () => false, announce: (st) => shown.push(st ? (st.stage === 'wait' ? 'wait' : `count ${st.left}`) : 'clear'), timer: (fn, ms) => { timers.push({ ms, fn }); },
    });
    return { order, shown, timers, on };
  };
  // @req FR:reactor/sweep-driver/run.stop.quit.settle
  it('forgets the input before the choice, and with nothing to wait for goes straight to the countdown', async () => {
    const r = rig(() => 0);
    r.on({ preventDefault: () => undefined });
    await flush();
    // No wait for a look at the runs: the countdown is on.
    expect(r.order.slice(0, 2)).toEqual(['chosen', 'drain']);
    expect(r.shown).toEqual(['count 10']);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.actions
  it('Quit now is always allowed: in the drain, in the wait, and in the countdown', async () => {
    let left = 1;
    const r = rig(() => left);
    r.on({ preventDefault: () => undefined });
    await flush();
    r.on.act('now');
    await flush();
    expect(r.order).toContain('quit');
    left = 0;
    const c = rig(() => 0);
    c.on({ preventDefault: () => undefined });
    await flush();
    c.on.act('now');
    await flush();
    expect(c.order.slice(-1)).toEqual(['quit']);
  });
});

describe('the first state of a quit', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit.report
  it('sets draining in the same tick as the quit, before any wait, and marks each step with its time', async () => {
    const marks: string[] = [];
    const order: string[] = [];
    let t = 0;
    let done: () => void = () => undefined;
    const on = quitGuard({
      stop: () => new Promise<void>((r) => { order.push('stop'); done = () => { marks.length; r(); }; }), close: async () => undefined, quit: () => undefined, timer: () => undefined,
      drain: (v) => order.push(`drain:${v}`), mark: (s) => { marks.push(`${s}@${t}`); }, now: () => t,
    });
    on({ preventDefault: () => undefined });
    expect(order[0]).toBe('drain:true');
    expect(marks.slice(0, 2)).toEqual(['quit-requested@0', 'draining-set@0']);
    t = 40;
    done();
    await flush();
    expect(marks).toEqual(['quit-requested@0', 'draining-set@0', 'work-stopped@40', 'exit@40']);
  });
  it('sets draining right after the owner picks Quit, before the stop', async () => {
    const order: string[] = [];
    const on = quitGuard({ stop: () => { order.push('stop'); return new Promise<void>(() => undefined); }, close: async () => undefined, quit: () => undefined, timer: () => undefined, active: () => 1, ask: async () => 'quit', drain: (v) => order.push(`drain:${v}`) });
    on({ preventDefault: () => undefined });
    await flush();
    expect(order.indexOf('drain:true')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('drain:true')).toBeLessThan(order.indexOf('stop'));
  });
});

describe('the speed of a quit', () => {
  // @req NFR:reactor/sweep-driver/perf.quit
  it('says what it does in the turn of the quit, names the sessions that keep working, and quits within 3 seconds with a host that never answers', async () => {
    const lines: { at: number; text: string }[] = [];
    const timers: { at: number; fn: () => void }[] = [];
    let t = 0;
    let quitAt = -1;
    const on = quitGuard({
      stop: () => new Promise<void>(() => undefined), close: async () => undefined, quit: () => { quitAt = t; }, active: () => 7, ask: async () => 'quit',
      status: (text) => lines.push({ at: t, text }), now: () => t, timer: (fn, ms) => { timers.push({ at: t + ms, fn }); },
    });
    on({ preventDefault: () => undefined });
    await flush();
    // The first line goes out in the turn of the quit, before any timer.
    expect(lines[0]).toEqual({ at: 0, text: 'Quitting.' });
    expect(lines.some((l) => l.text === 'Saving your work. 7 sessions keep working.')).toBe(true);
    // Run the timers in order of time, as a clock would.
    for (let guard = 0; guard < 20 && quitAt < 0; guard++) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift();
      if (!next) { await flush(); continue; }
      t = next.at;
      next.fn();
      await flush();
    }
    expect(lines.map((l) => l.text)).toContain('Still saving. Reactor closes in a moment.');
    expect(lines.map((l) => l.text)).toContain('Closing Reactor.');
    expect(quitAt).toBeGreaterThan(0);
    expect(quitAt).toBeLessThan(3000);
  });

  // @req NFR:reactor/sweep-driver/perf.quit
  it('quits at once, with no wait, when the stop finishes fast', async () => {
    let quitAt = -1;
    const t0 = performance.now();
    const on = quitGuard({ stop: async () => undefined, close: async () => undefined, quit: () => { quitAt = performance.now() - t0; }, active: () => 7, ask: async () => 'quit' });
    on({ preventDefault: () => undefined });
    await flush();
    await new Promise((ok) => setTimeout(ok, 20));
    expect(quitAt).toBeGreaterThanOrEqual(0);
    expect(quitAt).toBeLessThan(100);
  });
});
