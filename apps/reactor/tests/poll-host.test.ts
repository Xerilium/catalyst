import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Poller } from '@xerilium/catalyst-queue/poll';
import { cacheFile, createReader, durationMs, pollFile, pollOptions, pollStore, wakeWatch, WAKE_LATE_MS } from '../src/host/queue';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-poll-'));

describe('poll timing from the policy file', () => {
  // @req FR:reactor/github-connection/poll.due.config
  it('reads seconds or a unit, and keeps the default for a missing or bad value', () => {
    expect([durationMs('30'), durationMs('45s'), durationMs('2m'), durationMs('1.5h'), durationMs('x'), durationMs('0'), durationMs(undefined)]).toEqual([30_000, 45_000, 120_000, 5_400_000, undefined, undefined, undefined]);
    const d = dir();
    const file = join(d, 'reactor.json');
    writeFileSync(file, JSON.stringify({ 'queue.poll.fast-floor': '20s', 'queue.poll.idle': '1m', 'queue.poll.max': 'soon', 'queue.poll.discover': '5m' }));
    expect(pollOptions(d, { REACTOR_QUEUE_CONFIG: file } as NodeJS.ProcessEnv)).toEqual({ fastFloorMs: 20_000, idleMs: 60_000, discoverMs: 300_000 });
  });

  // @req FR:reactor/github-connection/poll.runtime
  it('reads the percent a learned run time must change to notify, and keeps the default for a bad one', () => {
    const d = dir();
    const file = join(d, 'reactor.json');
    const env = { REACTOR_QUEUE_CONFIG: file } as NodeJS.ProcessEnv;
    writeFileSync(file, JSON.stringify({ 'queue.poll.runtimeChangePct': '50' }));
    expect(pollOptions(d, env)).toEqual({ runtimeChangePct: 50 });
    writeFileSync(file, JSON.stringify({ 'queue.poll.runtimeChangePct': 'lots' }));
    expect(pollOptions(d, env)).toEqual({});
  });
});

describe('poll file', () => {
  // @req FR:reactor/github-connection/poll.learn.keep
  it('sits beside the saved list, built with the platform path join', () => {
    const d = dir();
    const env = { REACTOR_CACHE_FILE: join(d, 'cache', 'queue.json') } as NodeJS.ProcessEnv;
    expect(pollFile(env)).toBe(join(dirname(cacheFile(env)), 'poll.json'));
    expect(pollFile({ ...env, REACTOR_POLL_FILE: join(d, 'p.json') })).toBe(join(d, 'p.json'));
  });

  // @req FR:reactor/github-connection/poll.learn.keep
  it('keeps learned check times across a restart, and writes only when they change', () => {
    const d = dir();
    const env = { REACTOR_POLL_FILE: join(d, 'sub', 'poll.json') } as NodeJS.ProcessEnv;
    const a = new Poller();
    a.learn('o/a', 'build', 360_000);
    const s1 = pollStore(env);
    s1.save(a);
    expect(existsSync(pollFile(env))).toBe(true);
    const b = new Poller({}, Date.now, pollStore(env).load());
    expect(b.duration('o/a', 'build')).toBe(360_000);
    writeFileSync(pollFile(env), 'changed by hand');
    s1.save(a);
    expect(readFileSync(pollFile(env), 'utf8')).toBe('changed by hand');
    expect(pollStore({ REACTOR_POLL_FILE: join(d, 'none.json') } as NodeJS.ProcessEnv).load()).toEqual({});
  });
});

describe('createReader poll state', () => {
  // @req FR:reactor/github-connection/poll.view
  it('gives the repos and the budget before any read', () => {
    const d = dir();
    const reader = createReader(d, { HOME: d, REACTOR_POLL_FILE: join(d, 'poll.json') } as NodeJS.ProcessEnv);
    expect(reader.polling()).toEqual({ repos: [], budget: {} });
  });
});

describe('wake watch', () => {
  // @req FR:reactor/github-connection/poll.catchup.drift
  it('calls a wake when the clock jumps past the beat by over 2 minutes, as after a sleep', () => {
    let t = 0;
    let wakes = 0;
    const w = wakeWatch({ onWake: () => { wakes++; }, now: () => t, everyMs: 60_000, every: () => ({}), stop: () => undefined });
    t += 60_000; w.tick();
    t += 60_000 + WAKE_LATE_MS; w.tick();
    expect(wakes).toBe(0);
    t += 8 * 3_600_000; w.tick();
    expect(wakes).toBe(1);
    t += 60_000; w.tick();
    expect(wakes).toBe(1);
  });
});

describe('createReader catch-up', () => {
  // @req FR:reactor/github-connection/poll.catchup
  it('has no repo to catch up before any read', () => {
    const d = dir();
    expect(createReader(d, { HOME: d, REACTOR_POLL_FILE: join(d, 'poll.json') } as NodeJS.ProcessEnv).catchUp()).toBe(0);
  });
});

describe('poll state across a restart', () => {
  // @req FR:reactor/github-connection/poll.start.state
  // @req FR:reactor/github-connection/poll.start.budget
  // @req FR:reactor/github-connection/poll.start
  it('saves the facts, the repo times and the quota, and the next start takes them back', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { Poller } = await import('@xerilium/catalyst-queue/poll');
    const { pollStore } = await import('../src/host/queue');
    const dir = mkdtempSync(join(tmpdir(), 'reactor-pollstate-'));
    const env = { REACTOR_POLL_FILE: join(dir, 'poll.json') } as NodeJS.ProcessEnv;
    try {
      const T = Date.parse('2026-12-19T12:00:00Z');
      const a = new Poller({}, () => T);
      a.setRepos(['o/a'], T);
      a.budget.core = { remaining: 3, limit: 5000, resetAt: new Date(T + 30 * 60_000).toISOString() };
      a.track('o/a', { url: 'https://github.com/o/a/pull/1', repo: 'o/a', number: 1, title: 't', author: 'me', draft: false, createdAt: '', updatedAt: '', headOid: 'h', body: '', labels: [], assignees: [], requested: [], reviews: [], mergeable: 'MERGEABLE', checks: [] } as never, 'SUCCESS', T);
      a.schedule('o/a', T, false);
      pollStore(env).save(a);
      const b = new Poller({}, () => T + 60_000);
      const kept = pollStore(env);
      b.restore(kept.loadState(), T + 60_000);
      expect(b.facts([])).toHaveLength(1);
      expect(b.nextAt('o/a')).toBe(a.nextAt('o/a'));
      expect(b.heldUntil(T + 60_000)).toBe(T + 30 * 60_000);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
