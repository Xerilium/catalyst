import { describe, expect, it } from 'vitest';
import { autoOn, binding, emptyHistory, fillOf, labelOf, limitsOf, memText, meterTone, pushHistory, railText, sparkPoints, stateWord, tipOf, toneOf, wholeIn, withHigh, type DriverView } from '../src/capacity';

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
  it('tones ok under 70%, warn from 70%, limit at 100%', () => {
    const at = (used: number) => toneOf(view({}, [{ kind: 'sessions', used, limit: 10 }]));
    expect(at(6)).toBe('ok');
    expect(at(7)).toBe('warn');
    expect(at(9)).toBe('warn');
    expect(at(10)).toBe('limit');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.state */
  it('shows off, paused, and held as states of their own', () => {
    expect(toneOf(view({ state: 'off', enabled: false }))).toBe('off');
    expect(toneOf(view({ state: 'paused' }))).toBe('paused');
    expect(toneOf(view({ state: 'held', reason: 'CPU 92% over 85%' }))).toBe('held');
  });

  /**
   * @req FR:reactor/sweep-driver/gauge.tip
   * @req FR:reactor/sweep-driver/gauge.ring.glyph
   */
  it('words the tip with the binding metric and the CPU, and the state when it does not run', () => {
    expect(tipOf(view())).toBe('Sessions: 2 of 3 · CPU 41%');
    expect(tipOf(view({}, view().capacity.meters, 'cpu'))).toBe('CPU 41%');
    expect(tipOf(view({ state: 'off', enabled: false }))).toBe('Auto-run off. Open to turn it on.');
    expect(tipOf(view({ state: 'paused', pausedBy: 'owner' }))).toBe('Paused by you. Open to resume.');
    expect(tipOf(view({ state: 'paused' }))).toBe('Auto-run is paused. Open to resume.');
    expect(tipOf(view({ state: 'held', reason: 'CPU 92% over 85%' }))).toBe('Waiting: CPU 92% over 85%. Runs start again by themselves.');
    expect(tipOf(view({ state: 'held' }, [{ kind: 'cpu', used: 92, limit: 85 }], 'cpu'))).toBe('Waiting: CPU 92% over 85%. Runs start again by themselves.');
    expect(labelOf(view())).toBe('Sessions: 2 of 3 · CPU 41%. Running');
    expect(stateWord(view({ state: 'held' }))).toBe('Waiting');
    expect(stateWord(view({ state: 'off', enabled: false }))).toBe('Off');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring */
  it('shortens the rail text', () => {
    expect(railText(view())).toBe('Capacity 2/3');
    expect(railText(view({}, view().capacity.meters, 'cpu'))).toBe('Capacity 41%');
    expect(railText(view({ state: 'off', enabled: false }))).toBe('Auto-run off');
    // @req FR:reactor/sweep-driver/why.tip
    expect(railText(view({ state: 'paused' }))).toBe('Paused');
    expect(railText(view({ state: 'held' }))).toBe('Waiting');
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
    expect(meterTone({ kind: 'cpu', used: 56, limit: 80 })).toBe('warn');
    expect(meterTone({ kind: 'sessions', used: 3, limit: 3 })).toBe('limit');
  });

  /**
   * @req FR:reactor/sweep-driver/settings.card.range
   * @req FR:reactor/sweep-driver/settings.card
   */
  it('reads the limits with their defaults, and accepts whole numbers in range only', () => {
    expect(limitsOf({})).toEqual({ sessions: 3, servers: 2, cpu: [80, 60], mem: [85, 70], retries: 2, stopAfter: 3 });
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
