import { describe, expect, it } from 'vitest';
import { createGovernor, parseLimits, DEFAULT_LIMITS } from '../src/host/driver/governor';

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
    expect(DEFAULT_LIMITS).toEqual({ maxSessions: 3, maxServers: 2, cpuHigh: 80, cpuLow: 60, memHigh: 85, memLow: 70 });
    expect(parseLimits({ 'queue.agent.maxSessions': '5', 'queue.agent.maxServers': '0', 'queue.agent.cpu': '90/50', 'queue.agent.mem': '95/80' })).toEqual({ maxSessions: 5, maxServers: 0, cpuHigh: 90, cpuLow: 50, memHigh: 95, memLow: 80 });
  });
  // @req FR:reactor/sweep-driver/governor.config
  it('reads the old key when the new one is missing and ignores junk', () => {
    expect(parseLimits({ 'queue.agent.maxWorkers': '4' }).maxSessions).toBe(4);
    expect(parseLimits({ 'queue.agent.maxWorkers': '4', 'queue.agent.maxSessions': '2' }).maxSessions).toBe(2);
    expect(parseLimits({ 'queue.agent.maxSessions': 'x', 'queue.agent.cpu': '30/60', 'queue.agent.mem': 'nope' })).toEqual(DEFAULT_LIMITS);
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
  it('refuses at the server limit', () => {
    const g = gov();
    expect(g.admit({ sessions: 0, servers: 1 }).ok).toBe(true);
    expect(g.admit({ sessions: 0, servers: 2 })).toEqual({ ok: false, reason: 'Servers at the limit of 2.' });
  });
});

describe('governor hold', () => {
  // @req FR:reactor/sweep-driver/governor.hold
  // @req FR:reactor/sweep-driver/governor.hold.resume
  it('holds above a high mark and resumes only below both low marks', () => {
    const g = gov();
    feed(g, 50, 50);
    expect(g.held()).toBe(false);
    feed(g, 90, 50);
    expect(g.held()).toBe(true);
    expect(g.admit({ sessions: 0, servers: 0 }).ok).toBe(false);
    // Between low and high: still held.
    feed(g, 70, 50);
    expect(g.held()).toBe(true);
    // Memory between its marks keeps the hold.
    feed(g, 70, 75);
    expect(g.held()).toBe(true);
    feed(g, 50, 60);
    expect(g.held()).toBe(false);
    expect(g.events().map((e) => e.event)).toEqual(['hold', 'resume']);
    expect(g.events()[0]!.reason).toMatch(/CPU/);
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
      { kind: 'sessions', used: 2, limit: 3 }, { kind: 'servers', used: 0, limit: 2 }, { kind: 'cpu', used: 40, limit: 80 }, { kind: 'mem', used: 50, limit: 85 },
    ]);
    expect(c.binding).toBe('sessions');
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
