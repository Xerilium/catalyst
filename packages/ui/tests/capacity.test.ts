import { describe, expect, it } from 'vitest';
import { autoOn, causeBrief, durText, gateOf, binding, emptyHistory, fillOf, prUrl, labelOf, limitsOf, memText, meterTone, pushHistory, railText, sparkPoints, stateWord, tipOf, toneOf, statusOf, wholeIn, withHigh, type DriverView, workOf } from '../src/capacity';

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
    expect(cpu(100.2)).toBe('error');
    const ses = (used: number) => toneOf(view({}, [{ kind: 'sessions', used, limit: 10 }]));
    expect(ses(9)).toBe('ok');
    expect(ses(10)).toBe('ok');
    expect(ses(37)).toBe('ok');
  });

  /** @req FR:reactor/sweep-driver/gauge.ring.state */
  it('shows off and paused as states of their own, and a wait as the state it augments', () => {
    expect(toneOf(view({ state: 'off', enabled: false }))).toBe('off');
    expect(toneOf(view({ state: 'paused' }))).toBe('paused');
    expect(toneOf(view({ state: 'waiting', reason: 'CPU 92% over 85%' }))).toBe('ok');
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
    expect(tipOf(view({ state: 'waiting' }, [{ kind: 'cpu', used: 92, limit: 85 }], 'cpu'))).toBe('Sweep: Running · CPU 92% over 85%');
    expect(labelOf(view())).toBe('Sweep: Running · Sessions: 2 of 3 · CPU 41%');
    expect(stateWord(view({ state: 'waiting' }))).toBe('Running');
    expect(stateWord(view({ state: 'off', enabled: false }))).toBe('Off');
    // A failed check names the action it needs. @req FR:reactor/sweep-driver/status.tip
    expect(tipOf(view({ state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full', label: 'Install Claude Code' } } as never))).toBe('Sweep: Install Claude Code');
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
    expect(memText(3 * 1024 * 1024)).toBe('3.0 TB');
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
    expect(limitsOf({})).toEqual({ sessions: 3, servers: 1, cpu: [80, 60], mem: [85, 70], retries: 3, localTimeoutMin: 60, loopTimeoutMin: 120, quickAuto: true, worktreeGB: 20 });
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
  it('is error, with a tip that says why, and stays the base look for other waits', () => {
    const base = { enabled: true, state: 'waiting', hold: 'check', capacity: { binding: 'sessions', meters: [] }, runs: [] } as never;
    expect(toneOf({ ...(base as object), signIn: 'expired' } as never)).toBe('error');
    expect(tipOf({ ...(base as object), signIn: 'none' } as never)).toMatch(/Not signed in/);
    expect(toneOf({ ...(base as object), hold: 'load' } as never)).toBe('ok');
  });
});

describe('the Auto-sweep status', () => {
  const meters = (cpu: number, mem = 10) => [{ kind: 'sessions', used: 1, limit: 3 }, { kind: 'servers', used: 0, limit: 2 }, { kind: 'cpu', used: cpu, limit: 85 }, { kind: 'mem', used: mem, limit: 85 }];
  const v = (over: Record<string, unknown> = {}) => ({ enabled: true, state: 'running', capacity: { binding: 'sessions', meters: meters(10) }, runs: [], ...over }) as never;
  /**
   * @req FR:reactor/sweep-driver/status.states
   * @req FR:reactor/sweep-driver/status.state.1
   * @req FR:reactor/sweep-driver/status.state.2
   * @req FR:reactor/sweep-driver/status.state.3
   * @req FR:reactor/sweep-driver/status.state.4
   * @req FR:reactor/sweep-driver/status.state.5
   * @req FR:reactor/sweep-driver/status.state.6
   * @req FR:reactor/sweep-driver/status.state.7
   * @req FR:reactor/sweep-driver/status.state.8
   * @req FR:reactor/sweep-driver/status.state.9
   * @req FR:reactor/sweep-driver/status.stack
   */
  it.each([
    ['1 disabled, not signed in, nothing queued', { enabled: false, state: 'off', signIn: 'none' }, 'disabled', 'off'],
    ['1 disabled, not signed in, AI actions queued', { enabled: false, state: 'off', signIn: 'none', aiQueued: 2 }, 'disabled', 'error'],
    ['2 disabled, signed in', { enabled: false, state: 'off' }, 'disabled', 'off'],
    ['3 running', {}, 'running', 'none'],
    ['4 paused', { state: 'paused' }, 'paused', 'pause'],
    ['5 CPU near the limit', { capacity: { binding: 'cpu', meters: meters(80) } }, 'running', 'warn'],
    ['5 CPU over the limit', { state: 'waiting', capacity: { binding: 'cpu', meters: meters(97) } }, 'running', 'error'],
    ['5 memory over the limit', { state: 'waiting', capacity: { binding: 'mem', meters: meters(10, 97) } }, 'running', 'error'],
    ['6 sessions at the limit', { state: 'waiting', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 3, limit: 3 }, { kind: 'cpu', used: 10, limit: 85 }] } }, 'running', 'none'],
    ['7 sign-in expired', { state: 'waiting', hold: 'check', signIn: 'expired' }, 'running', 'error'],
    ['7 sign-in expired while paused', { state: 'paused', signIn: 'expired' }, 'paused', 'error'],
    ['8 setup, fully blocked', { state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'full' } }, 'running', 'error'],
    ['8 setup, partly blocked', { state: 'waiting', hold: 'check', block: { kind: 'setup', level: 'partial' } }, 'running', 'warn'],
    ['9 GitHub quota', { state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z' } }, 'running', 'warn'],
    ['stack: quota and CPU over, the worse wins', { state: 'waiting', quota: {}, capacity: { binding: 'cpu', meters: meters(97) } }, 'running', 'error'],
  ] as const)('maps %s to its base and its icon', (_, over, base, icon) => {
    const s = statusOf(v(over));
    expect(s.base).toBe(base);
    expect(s.icon).toBe(icon);
  });
  /** @req FR:reactor/sweep-driver/status.words */
  it('never says Held, Waiting, or Busy in the tip or the state word', () => {
    for (const over of [{ state: 'waiting', reason: 'CPU 97%' }, { state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z' } }, { state: 'waiting', signIn: 'none' }, { state: 'waiting', block: { kind: 'setup', level: 'partial', label: 'Fix limits' } }, { state: 'paused' }, { enabled: false, state: 'off' }]) {
      expect(tipOf(v(over))).not.toMatch(/\b(Held|Waiting|Busy)\b/);
      expect(stateWord(v(over))).not.toMatch(/\b(Held|Waiting|Busy)\b/);
    }
    expect(stateWord(v({ state: 'waiting', reason: 'CPU 97%' }))).toBe('Running');
  });
  /** @req FR:reactor/sweep-driver/status.tip */
  it('adds the cause to the base state in the tip', () => {
    expect(tipOf(v({ state: 'waiting', capacity: { binding: 'cpu', meters: meters(97) } }))).toMatch(/^Sweep: Running · CPU 97% over 85%/);
    expect(tipOf(v({ state: 'waiting', quota: { resetAt: '2026-12-13T12:30:00Z' } }))).toMatch(/^Sweep: Running · GitHub rate limit reached\. Resumes /);
    expect(tipOf(v({ state: 'waiting', block: { kind: 'setup', level: 'full', label: 'Install Claude Code' } }))).toBe('Sweep: Install Claude Code');
  });
});

describe('the GitHub quota severity', () => {
  const soon = new Date(Date.now() + 5 * 60_000).toISOString();
  const late = new Date(Date.now() + 40 * 60_000).toISOString();
  const q = (quota: Record<string, unknown>) => ({ enabled: true, state: 'waiting', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 1, limit: 4 }] }, runs: [], quota }) as never;
  /** @req FR:reactor/sweep-driver/status.quota.severity */
  it('is yellow while the reset is within 15 minutes and red when it is further away', () => {
    expect(statusOf(q({ resetAt: soon }))).toMatchObject({ icon: 'warn', tone: 'warn' });
    expect(statusOf(q({ resetAt: late }))).toMatchObject({ icon: 'error', tone: 'error' });
  });
  /** @req FR:reactor/sweep-driver/status.quota.severity */
  it('takes the severity the host sends over the reset time', () => {
    expect(statusOf(q({ resetAt: soon, severity: 'critical' }))).toMatchObject({ icon: 'error', tone: 'error' });
    expect(statusOf(q({ resetAt: late, severity: 'warn' }))).toMatchObject({ icon: 'warn', tone: 'warn' });
  });
  /** @req FR:reactor/sweep-driver/status.tip */
  it('names a cause in the tip for every warning and error, never a bare state', () => {
    const cases: Record<string, unknown>[] = [
      { quota: { resetAt: late } },
      { quota: { resetAt: soon } },
      { block: { kind: 'setup', level: 'partial', label: 'Set up cloud runs' } },
      { block: { kind: 'setup', level: 'full', label: 'Install Claude Code' } },
      { signIn: 'expired' },
      { state: 'waiting', capacity: { binding: 'cpu', meters: [{ kind: 'cpu', used: 97, limit: 85 }] } },
    ];
    for (const c of cases) {
      const view = { enabled: true, state: 'running', capacity: { binding: 'sessions', meters: [{ kind: 'sessions', used: 1, limit: 4 }] }, runs: [], ...c } as never;
      const st = statusOf(view);
      if (st.icon === 'warn' || st.icon === 'error') expect(tipOf(view).replace(/^Sweep: /, '')).not.toMatch(/^(Running|Warning|Error)?$/);
      if (st.icon === 'warn' || st.icon === 'error') expect(tipOf(view)).toMatch(/·|Install|Sign|sign/);
    }
  });
});

// @req FR:reactor/sweep-driver/monitor.volume.decimal
describe('diskText', () => {
  it('writes decimal units like Finder', async () => {
    const { diskText } = await import('../src/capacity');
    expect(diskText(1_995_218)).toBe('2.0 TB');
    expect(diskText(1_826_023)).toBe('1.8 TB');
    expect(diskText(169_000)).toBe('169.0 GB');
    expect(diskText(512)).toBe('512 MB');
    expect(diskText(undefined)).toBe('–');
  });
});
