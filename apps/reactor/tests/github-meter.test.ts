import { describe, expect, it } from 'vitest';
import { createGithubMeter } from '../src/host/github-meter';

const MIN = 60_000;

describe('github meter', () => {
  // @req FR:reactor/sweep-driver/monitor.github
  it('counts requests by hour, counts 304 and GraphQL apart, and drops what is older than a day', () => {
    let t = Date.parse('2026-12-20T12:00:00Z');
    const m = createGithubMeter({ now: () => t });
    for (let i = 0; i < 5; i++) m.count('https://api.github.com/repos/o/r/pulls', 200);
    m.count('https://api.github.com/repos/o/r/pulls', 304);
    m.count('https://api.github.com/graphql', 200);
    t += 30 * MIN;
    m.count('https://api.github.com/user', 200);
    expect(m.view().lastHour).toEqual({ requests: 8, notModified: 1, graphql: 1 });
    t += 40 * MIN;
    // The first 7 left the last hour; the one at +30 stays.
    expect(m.view().lastHour.requests).toBe(1);
    expect(m.view().hours).toHaveLength(24);
    expect(m.view().hours.slice(-2)).toEqual([7, 1]);
    t += 25 * 60 * MIN;
    expect(m.view().hours.every((n) => n === 0)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/monitor.github
  it('reports the quota used as the limit minus what is left, for each resource', () => {
    const m = createGithubMeter({ now: () => 0 });
    expect(m.view({ graphql: { remaining: 4846, limit: 5000, resetAt: 'r1' }, core: { remaining: 5000, limit: 5000, resetAt: 'r2' } }).quota).toEqual([
      { resource: 'graphql', label: 'GraphQL', used: 154, limit: 5000, resetAt: 'r1' }, { resource: 'core', label: 'REST', used: 0, limit: 5000, resetAt: 'r2' },
    ]);
  });
  // @req FR:reactor/sweep-driver/monitor.github
  it('counts each request a wrapped fetch sends, including a failed one by its status', async () => {
    const m = createGithubMeter({ now: () => 0 });
    const f = m.wrap(async (url: string) => ({ status: url.endsWith('/x') ? 304 : 200 }));
    await f('https://api.github.com/graphql');
    await f('https://api.github.com/x');
    expect(m.view().lastHour).toEqual({ requests: 2, notModified: 1, graphql: 1 });
  });
});
