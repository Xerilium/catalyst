import { describe, expect, it } from 'vitest';
import { autoOn, causeBrief, durText, gateOf, binding, emptyHistory, fillOf, prUrl, labelOf, limitsOf, memText, meterTone, pushHistory, railText, sparkPoints, stateWord, tipOf, toneOf, wholeIn, withHigh, type DriverView, workOf } from '../src/capacity';

const view = (over: Partial<DriverView> = {}, meters = [{ kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 1, limit: 2 }, { kind: 'cpu', used: 41, limit: 80 }, { kind: 'mem', used: 58, limit: 85 }] as DriverView['capacity']['meters'], bind: DriverView['capacity']['binding'] = 'sessions'): DriverView => ({ enabled: true, state: 'running', capacity: { meters, binding: bind }, ...over });

describe('the capacity view model', () => {
  /** @req FR:reactor/sweep-driver/gauge.ring */
  it('fills the ring with used over limit of the binding metric', () => {
    expect(binding(view())?.kind).toBe('sessions');
    expect(fillOf(view())).toBeCloseTo(2 / 3);
    // The host names none that exists: the highest ratio binds.
    expect(binding(view({}, view().capacity.meters, 'cpu' as never))?.kind).toBe('cpu');
    expect(binding(view({ capacity: { meters: [{ kind: 'cpu', used: 10, limit: 80 }, { kind: 'mem', used: 80, limit: 85 }], binding: 'sessions' } }))?.kind).toBe('mem');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.tone */
  it('tones CPU and memory ok to 90% of the limit, warn above it, and over above the limit, and sessions always ok', () => {
    const cpu = (used: number) => toneOf(view({}, [{ kind: 'cpu', used, limit: 100 }]));
    expect(cpu(70)).toBe('ok');
    expect(cpu(90)).toBe('ok');
    expect(cpu(90.5)).toBe('warn');
    expect(cpu(100)).toBe('warn');
    expect(cpu(100.2)).toBe('over');
    const ses = (used: number) => toneOf(view({}, [{ kind: 'sessions', used, limit: 10 }]));
    expect(ses(9)).toBe('ok');
    expect(ses(10)).toBe('ok');
    expect(ses(37)).toBe('ok');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.state */
  it('shows off, paused, and held as states of their own', () => {
    expect(toneOf(view({ state: 'off', enabled: false }))).toBe('off');
    expect(toneOf(view({ state: 'paused' }))).toBe('paused');
    expect(toneOf(view({ state: 'waiting', reason: 'CPU 92% over 85%' }))).toBe('held');
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.tip
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  it('words the tip as Auto-sweep and its state, then the binding metric and the CPU while it runs', () => {
    expect(tipOf(view())).toBe('Sweep: Running · Sessions: 2 of 3 · CPU 41%');
    expect(tipOf(view({}, view().capacity.meters, 'cpu'))).toBe('Sweep: Running · CPU 41%');
    expect(tipOf(view({ state: 'off', enabled: false }))).toBe('Sweep: Off. Open to turn it on.');
    expect(tipOf(view({ state: 'paused', pausedBy: 'owner' }))).toBe('Sweep: Paused by you. Open to resume.');
    expect(tipOf(view({ state: 'paused' }))).toBe('Sweep: Paused. Open to resume.');
    expect(tipOf(view({ state: 'waiting', reason: 'CPU 92% over 85%' }))).toBe('Sweep: Waiting for capacity: CPU 92% over 85%. Runs start again when it clears.');
    expect(tipOf(view({ state: 'waiting' }, [{ kind: 'cpu', used: 92, limit: 85 }], 'cpu'))).toBe('Sweep: Waiting for capacity: CPU 92% over 85%. Runs start again when it clears.');
    expect(labelOf(view())).toBe('Sweep: Running · Sessions: 2 of 3 · CPU 41%');
    expect(stateWord(view({ state: 'waiting' }))).toBe('Waiting for capacity');
    expect(stateWord(view({ state: 'off', enabled: false }))).toBe('Off');
    // A failed check holds until it is fixed, so the tip names the fix, not a wait. @req FR:reactor/sweep-driver/switch.state.check
    expect(tipOf(view({ state: 'waiting', hold: 'check', reason: "Can't run: Claude Code is not signed in." }))).toBe("Sweep: Runs are on hold: Can't run: Claude Code is not signed in. Set up Auto-sweep to fix it.");
  });

  /** @req FR:reactor/sweep-driver/gauge.label */
  it('reads Auto-sweep in the rail in every state, never Capacity', () => {
    for (const v of [view(), view({}, view().capacity.meters, 'cpu'), view({ state: 'off', enabled: false }), view({ state: 'paused' }), view({ state: 'waiting' })]) expect(railText(v)).toBe('');
  });

  /** @req FR:reactor/sweep-driver/monitor.meters */
  it('keeps the last 60 polls of each meter as used over limit', () => {
    let h = emptyHistory();
    for (let i = 0; i < 70; i++) h = pushHistory(h, view());
    expect(h.sessions).toHaveLength(60);
    expect(h.cpu[0]).toBeCloseTo(41 / 80);
    expect(sparkPoints([0, 1], 100, 20)).toBe('0,20 100,0');
    expect(sparkPoints([], 100, 20)).toBe('');
    expect(memText(340)).toBe('340 MB');
    expect(memText(2048)).toBe('2.0 GB');
  });

  /** @req FR:reactor/sweep-driver/monitor.meters.tone */
  it('tones each meter by pressure with the thresholds of the ring', () => {
    expect(meterTone({ kind: 'cpu', used: 10, limit: 80 })).toBe('ok');
    expect(meterTone({ kind: 'cpu', used: 72, limit: 80 })).toBe('ok');
    expect(meterTone({ kind: 'cpu', used: 73, limit: 80 })).toBe('warn');
    expect(meterTone({ kind: 'sessions', used: 3, limit: 3 })).toBe('ok');
    expect(meterTone({ kind: 'servers', used: 2, limit: 3 })).toBe('ok');
    expect(meterTone({ kind: 'mem', used: 90, limit: 85 })).toBe('over');
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card.range
   * @req FR:reactor/sweep-driver/settings.card
   */
  it('reads the limits with their defaults, and accepts whole numbers in range only', () => {
    expect(limitsOf({})).toEqual({ sessions: 3, servers: 1, cpu: [80, 60], mem: [85, 70], retries: 3 });
    expect(limitsOf({ 'queue.agent.maxWorkers': '5' }).sessions).toBe(5);
    expect(limitsOf({ 'queue.agent.maxWorkers': '5', 'queue.agent.maxSessions': '4', 'queue.agent.cpu': '70/50' })).toMatchObject({ sessions: 4, cpu: [70, 50] });
    expect(autoOn({})).toBe(false);
    expect(autoOn({ 'queue.agent.auto': 'true' })).toBe(true);
    expect(wholeIn('3', 1, 16)).toBe(3);
    expect(wholeIn('0', 1, 16)).toBeUndefined();
    expect(wholeIn('17', 1, 16)).toBeUndefined();
    expect(wholeIn('2.5', 1, 16)).toBeUndefined();
    expect(wholeIn('', 1, 16)).toBeUndefined();
    expect(wholeIn('0', 0, 16)).toBe(0);
    expect(withHigh([80, 60], 90)).toBe('90/60');
    expect(withHigh([80, 60], 50)).toBe('50/30');
  });
});

describe('the cause line of the popover', () => {
  const usage = { ok: true, mem: [{ label: 'Google Chrome', procs: 9, reactor: 0, memMB: 3174, memPct: 19 }, { label: 'Claude', procs: 4, reactor: 2, memMB: 2458, memPct: 15 }, { label: 'Docker', procs: 6, reactor: 0, memMB: 1946, memPct: 12 }], cpu: [{ label: 'Dev servers', stem: 'vite', procs: 1, reactor: 1, memMB: 300, memPct: 2, cpu: 9 }], servers: { reactor: 1, other: 2 }, sessions: { reactor: 2, other: 1 } };
  /** @req FR:reactor/sweep-driver/gauge.popover.usage */
  it('names the top consumers in one line, with no figures', () => {
    expect(causeBrief({ kind: 'mem', used: 87.4, limit: 85, level: 'over', text: 'x', usage })).toBe('Memory 87%: Google Chrome, Claude, Docker');
    expect(causeBrief({ kind: 'cpu', used: 72, limit: 80, level: 'near', text: 'x', usage })).toBe('CPU 72%: Dev servers (vite)');
    expect(causeBrief({ kind: 'sessions', used: 3, limit: 3, level: 'over', text: 'x', usage })).toBe('Sessions 3 of 3: 2 started by Reactor, 1 outside');
    expect(causeBrief({ kind: 'mem', used: 70, limit: 85, level: 'near', text: 'Memory 70%: Google Chrome 3.1 GB.' })).toBe('Memory 70%: Google Chrome 3.1 GB');
  });
});

describe('the AI action gate', () => {
  /**
   * @req FR:reactor/sweep-driver/ai.menu
   * @req FR:reactor/sweep-driver/ai.menu.host
   */
  it('follows the host, offers all with no driver, and none while the state is unknown', () => {
    expect(gateOf(undefined)).toEqual({ ready: true });
    expect(gateOf({ view: null, error: '' })).toEqual({ ready: false, reason: 'Checking AI actions…' });
    expect(gateOf({ view: null, error: 'boom' })).toEqual({ ready: false, reason: 'Reactor gave no answer. Restart Reactor and try again.' });
    expect(gateOf({ view: view({ aiActions: { ready: false, reason: 'Sign in to Claude Code', fix: 'setup' } }), error: '' })).toEqual({ ready: false, reason: 'Sign in to Claude Code', fix: 'setup' });
    expect(gateOf({ view: view({ aiActions: { ready: true } }), error: '' })).toEqual({ ready: true });
  });
});

describe('the run duration and PR link', () => {
  /** @req FR:reactor/sweep-driver/monitor.table.row */
  it('says the duration in seconds, minutes, and hours, and a dash when unknown', () => {
    expect([durText(42_000), durText(120_000), durText(125_000), durText(3_780_000), durText(NaN), durText(-1)]).toEqual(['42 s', '2 min', '2 min 5 s', '1 h 3 min', '–', '–']);
  });
  /** @req FR:reactor/sweep-driver/monitor.table.detail */
  it('links a run key to its PR on GitHub', () => {
    expect(prUrl('acme/app#7')).toBe('https://github.com/acme/app/pull/7');
    expect(prUrl('bad')).toBe('');
  });
  /** @req FR:reactor/sweep-driver/gauge.progress */
  it('reads the work from one source', () => {
    expect(workOf(view({ flyout: { nav: { active: 8, queued: 3 } } as never }), 0)).toEqual({ active: 8, queued: 3, remaining: 11 });
    expect(workOf(view(), 2)).toEqual({ active: 2, queued: 0, remaining: 2 });
  });
});

describe('the tone when held for sign-in', () => {
  /** @req FR:reactor/sweep-driver/held.signin.tone */
  it('is error, with a tip that says why, and stays held for other causes', () => {
    const base = { enabled: true, state: 'waiting', hold: 'check', capacity: { binding: 'sessions', meters: [] }, runs: [] } as never;
    expect(toneOf({ ...(base as object), signIn: 'expired' } as never)).toBe('error');
    expect(tipOf({ ...(base as object), signIn: 'none' } as never)).toMatch(/Not signed in/);
    expect(toneOf(base)).toBe('held');
  });
});
