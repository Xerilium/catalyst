import { describe, expect, it } from 'vitest';
import { createGovernor, parseLimits, DEFAULT_LIMITS } from '../src/host/driver/governor';
import type { Usage } from '../src/host/driver/types';

const gov = (values: Record<string, string> = {}) => {
  let t = 0;
  const g = createGovernor({ limits: () => parseLimits(values), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, t++)) });
  return g;
};
const feed = (g: ReturnType<typeof gov>, cpu: number, mem: number, n = 3) => { for (let i = 0; i < n; i++) g.push({ cpu, mem }); };

describe('governor limits', () => {
  // @req FR:reactor/sweep-driver/governor.config
  it('defaults every limit and reads the pairs', () => {
    expect(parseLimits({})).toEqual(DEFAULT_LIMITS);
    expect(DEFAULT_LIMITS).toEqual({ maxSessions: 3, maxServers: 1, cpuHigh: 80, cpuLow: 60, memHigh: 85, memLow: 70, nearPercent: 80 });
    expect(parseLimits({ 'queue.agent.maxSessions': '5', 'queue.agent.maxServers': '0', 'queue.agent.cpu': '90/50', 'queue.agent.mem': '95/80', 'queue.driver.nearPercent': '60' })).toEqual({ maxSessions: 5, maxServers: 0, cpuHigh: 90, cpuLow: 50, memHigh: 95, memLow: 80, nearPercent: 60 });
  });
  // @req FR:reactor/sweep-driver/governor.config
  it('reads the old key when the new one is missing and ignores junk', () => {
    expect(parseLimits({ 'queue.agent.maxWorkers': '4' }).maxSessions).toBe(4);
    expect(parseLimits({ 'queue.agent.maxWorkers': '4', 'queue.agent.maxSessions': '2' }).maxSessions).toBe(2);
    expect(parseLimits({ 'queue.agent.maxSessions': 'x', 'queue.agent.cpu': '30/60', 'queue.agent.mem': 'nope', 'queue.driver.nearPercent': '49' })).toEqual(DEFAULT_LIMITS);
    expect(parseLimits({ 'queue.driver.nearPercent': '100' }).nearPercent).toBe(DEFAULT_LIMITS.nearPercent);
    expect(parseLimits({ 'queue.driver.nearPercent': '99' }).nearPercent).toBe(99);
  });
});

describe('governor admit', () => {
  // @req FR:reactor/sweep-driver/governor.sessions
  it('refuses at the session limit', () => {
    const g = gov();
    expect(g.admit({ sessions: 2, servers: 0 }).ok).toBe(true);
    expect(g.admit({ sessions: 3, servers: 0 })).toEqual({ ok: false, reason: 'Sessions at the limit of 3.' });
    expect(g.admit({ sessions: 4, servers: 0 }).ok).toBe(false);
  });
  // @req FR:reactor/sweep-driver/governor.external.limit
  it('counts only the sessions it is given, so other Claude Code sessions never count against the limit', () => {
    const g = gov();
    expect(g.admit({ sessions: 0, servers: 0 }).ok).toBe(true);
    expect(g.capacity({ sessions: 0, servers: 0 }).meters[0]).toEqual({ kind: 'sessions', used: 0, limit: 3 });
  });
  // @req FR:reactor/sweep-driver/governor.servers
  it('refuses only work that starts a server at the server limit', () => {
    const g = gov();
    expect(g.admit({ sessions: 0, servers: 0 }, { server: true }).ok).toBe(true);
    expect(g.admit({ sessions: 0, servers: 1 }, { server: true })).toEqual({ ok: false, reason: 'Servers at the limit of 1.' });
    expect(g.admit({ sessions: 0, servers: 1 }).ok).toBe(true);
  });
});

describe('governor hold', () => {
  // @req FR:reactor/sweep-driver/governor.hold
  // @req FR:reactor/sweep-driver/governor.hold.resume
  it('holds above a high mark and resumes below the release mark of both', () => {
    const g = gov();
    feed(g, 50, 50);
    expect(g.held()).toBe(false);
    feed(g, 90, 50);
    expect(g.held()).toBe(true);
    expect(g.admit({ sessions: 0, servers: 0 }).ok).toBe(false);
    // Inside 5 points of the high mark: still held.
    feed(g, 77, 82);
    expect(g.held()).toBe(true);
    // Memory inside 5 points of its high mark keeps the hold.
    feed(g, 70, 82);
    expect(g.held()).toBe(true);
    feed(g, 74, 79);
    expect(g.held()).toBe(false);
    expect(g.events().map((e) => e.event)).toEqual(['hold', 'resume']);
    expect(g.events()[0]!.reason).toMatch(/CPU/);
  });
  // @req FR:reactor/sweep-driver/governor.hold.resume
  it('releases a memory hold under the high mark, not only under the low mark', () => {
    const g = gov();
    feed(g, 10, 90);
    expect(g.held()).toBe(true);
    // 78% is above the low mark of 70% but under the release mark of 80%: it must not stick.
    feed(g, 10, 78);
    expect(g.held()).toBe(false);
  });
  // @req FR:reactor/sweep-driver/governor.hold.resume
  it('keeps a low mark that is above the release mark', () => {
    const g = gov({ 'queue.agent.mem': '90/88' });
    feed(g, 10, 95);
    feed(g, 10, 87);
    expect(g.held()).toBe(false);
  });
  // @req FR:reactor/sweep-driver/governor.hold.live
  it('releases when a raised limit puts the load under the new release mark', () => {
    const values: Record<string, string> = {};
    const g = createGovernor({ limits: () => parseLimits(values) });
    feed(g, 10, 90);
    expect(g.held()).toBe(true);
    values['queue.agent.mem'] = '99/70';
    g.push({ cpu: 10, mem: 90 });
    expect(g.held()).toBe(false);
  });
  // @req FR:reactor/sweep-driver/governor.hold
  it('holds on memory alone', () => {
    const g = gov();
    feed(g, 10, 90);
    expect(g.held()).toBe(true);
    expect(g.reason()).toMatch(/Memory/);
  });
  // @req FR:reactor/sweep-driver/governor.hold.smooth
  it('averages the last 3 samples, so one spike does not hold', () => {
    const g = gov();
    feed(g, 40, 40, 3);
    g.push({ cpu: 100, mem: 40 });
    expect(g.held()).toBe(false);
    g.push({ cpu: 100, mem: 40 });
    expect(g.held()).toBe(false);
    g.push({ cpu: 100, mem: 40 });
    expect(g.held()).toBe(true);
  });
  // @req FR:reactor/sweep-driver/governor.nokill
  it('has no way to stop a run', () => {
    const g = gov() as unknown as Record<string, unknown>;
    expect(Object.keys(g).some((k) => /kill|stop|cancel/i.test(k))).toBe(false);
  });
});

describe('capacity', () => {
  // @req FR:reactor/sweep-driver/governor.output
  // @req FR:reactor/sweep-driver/$capacity
  it('lists each metric and the binding one', () => {
    const g = gov();
    feed(g, 40, 50);
    const c = g.capacity({ sessions: 2, servers: 0 });
    expect(c.meters).toEqual([
      { kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 0, limit: 1 }, { kind: 'cpu', used: 40, limit: 80 }, { kind: 'mem', used: 50, limit: 85 },
    ]);
    expect(c.binding).toBe('sessions');
    expect(c.near).toBe(DEFAULT_LIMITS.nearPercent);
    feed(g, 79, 50);
    expect(g.capacity({ sessions: 1, servers: 0 }).binding).toBe('cpu');
  });
  // @req FR:reactor/sweep-driver/governor.output
  // @req FR:reactor/sweep-driver/$capacity
  it('handles a zero limit without a divide error', () => {
    const g = gov({ 'queue.agent.maxServers': '0' });
    expect(g.capacity({ sessions: 0, servers: 0 }).binding).toBe('servers');
  });
});

const USAGE: Usage = {
  ok: true,
  mem: [
    { label: 'Google Chrome', procs: 12, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 20 },
    { label: 'Claude Code sessions', procs: 4, reactor: 2, memMB: 2458, memPct: 15, cpu: 8 },
    { label: 'Docker', procs: 3, reactor: 0, memMB: 1946, memPct: 11.9, cpu: 2 },
  ],
  cpu: [
    { label: 'Google Chrome', procs: 12, reactor: 0, memMB: 3174, memPct: 19.4, cpu: 20 },
    { label: 'Dev servers', stem: 'vite', procs: 2, reactor: 2, memMB: 300, memPct: 1.8, cpu: 12.5 },
  ],
  servers: { reactor: 2, other: 3 },
  sessions: { reactor: 2, other: 1 },
};
const idle = { sessions: 0, servers: 0 };

describe('governor cause', () => {
  // @req FR:reactor/sweep-driver/governor.near
  it('moves the near mark with the limit and the setting', () => {
    // Memory limit 85 and near 80 put the mark at 68.
    const g = gov();
    feed(g, 10, 70);
    expect(g.causes(idle).map((c) => [c.kind, c.level])).toEqual([['mem', 'near']]);
    feed(g, 10, 60);
    expect(g.causes(idle)).toEqual([]);
    // A higher limit moves the mark up: 95 * 0.8 = 76.
    const hi = gov({ 'queue.agent.mem': '95/80' });
    feed(hi, 10, 70);
    expect(hi.causes(idle)).toEqual([]);
    // A higher setting moves the mark up too: 85 * 0.9 = 76.5.
    const set = gov({ 'queue.driver.nearPercent': '90' });
    feed(set, 10, 70);
    expect(set.causes(idle)).toEqual([]);
    // A lower setting moves it down: 85 * 0.6 = 51.
    const low = gov({ 'queue.driver.nearPercent': '60' });
    feed(low, 10, 55);
    expect(low.causes(idle).map((c) => c.kind)).toEqual(['mem']);
  });
  // @req FR:reactor/sweep-driver/governor.cause
  // @req FR:reactor/sweep-driver/$cause
  it('names the top consumers of the most pressing metric', () => {
    const g = gov();
    feed(g, 70, 87);
    const [first, second] = g.causes(idle, USAGE);
    expect(first).toEqual({ kind: 'mem', used: 87, limit: 85, level: 'over', text: 'Memory 87%: Google Chrome 3.1 GB, Claude Code sessions 2.4 GB, Docker 1.9 GB.', usage: USAGE });
    expect(second).toMatchObject({ kind: 'cpu', level: 'near', text: 'CPU 70%: Google Chrome 20%, Dev servers (vite) 12.5%.' });
    expect(g.causes(idle)[0]!.text).toBe('Memory 87%.');
  });
  // @req FR:reactor/sweep-driver/governor.top.fail
  // @req FR:reactor/sweep-driver/governor.top.windows
  it('says when the list cannot be read, and that Windows ranks by memory only', () => {
    const g = gov();
    feed(g, 90, 10);
    expect(g.causes(idle, { ...USAGE, ok: false, mem: [], cpu: [] })[0]!.text).toBe("CPU 90%. Cannot read the process list.");
    expect(g.causes(idle, { ...USAGE, memOnly: true, cpu: [] })[0]!.text).toBe('CPU 90%. Windows shows memory only per process.');
  });
  // @req FR:reactor/sweep-driver/governor.cause.count
  it('names the split for sessions and servers', () => {
    const g = gov();
    feed(g, 10, 10);
    expect(g.causes({ sessions: 3, servers: 1 }, USAGE).map((c) => c.text)).toEqual(['Sessions 3 of 3: 2 by Reactor, 1 other.', 'Servers 1 of 1: 2 by Reactor, 3 other.']);
    expect(g.causes({ sessions: 3, servers: 0 })[0]!.text).toBe('Sessions 3 of 3.');
    // A zero limit with nothing used is no cause.
    expect(gov({ 'queue.agent.maxServers': '0' }).causes(idle)).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/governor.cause.held
  it('names the top consumers in the held reason', () => {
    const g = gov();
    feed(g, 10, 88);
    expect(g.reason()).toBe('Memory 88% is over 85%.');
    expect(g.reason(USAGE)).toBe('Memory 88% is over 85%: Google Chrome 3.1 GB, Claude Code sessions 2.4 GB, Docker 1.9 GB.');
    expect(g.reason({ ...USAGE, ok: false })).toBe('Memory 88% is over 85%.');
  });
});

describe('governor admit for a check', () => {
  // @req FR:reactor/sweep-driver/governor.sessions.ai
  it('ignores the session and server limits for a run with no AI, and keeps the CPU and memory hold', () => {
    const g = gov();
    expect(g.admit({ sessions: 3, servers: 1 }, { ai: false })).toEqual({ ok: true });
    expect(g.admit({ sessions: 3, servers: 0 }).ok).toBe(false);
    g.push({ cpu: 99, mem: 10 });
    expect(g.admit({ sessions: 0, servers: 0 }, { ai: false }).ok).toBe(false);
  });
});

describe('a run the owner asked for', () => {
  // @req FR:reactor/sweep-driver/run.now.load
  it('starts through a CPU or memory hold, and waits only for the session limit or memory over 90 percent', () => {
    const g = gov();
    feed(g, 95, 60);
    expect(g.held()).toBe(true);
    expect(g.admit({ sessions: 0, servers: 0 }).ok).toBe(false);
    expect(g.admit({ sessions: 0, servers: 0 }, { requested: true }).ok).toBe(true);
    expect(g.admit({ sessions: 3, servers: 0 }, { requested: true })).toEqual({ ok: false, reason: 'Sessions at the limit of 3.' });
    feed(g, 20, 93);
    expect(g.admit({ sessions: 0, servers: 0 }, { requested: true })).toEqual({ ok: false, reason: 'Waiting for memory: 93% used' });
    feed(g, 20, 88);
    expect(g.admit({ sessions: 0, servers: 0 }, { requested: true }).ok).toBe(true);
  });
});
