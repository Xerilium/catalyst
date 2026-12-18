import { afterEach, describe, expect, it } from 'vitest';
import type { PollView, QueueList } from '@xerilium/catalyst-queue/schema';
import { nextWake, WAKE_MIN_MS } from '../src/host/queue';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const at = (ms: number) => new Date(NOW + ms).toISOString();
const pv = (over: Partial<PollView> = {}): PollView => ({ repos: [{ repo: 'a/x', nextAt: at(120_000), running: 0 }, { repo: 'a/y', nextAt: at(30_000), running: 1 }], budget: {}, ...over });

describe('the timed read', () => {
  // @req FR:reactor/github-connection/poll.wake
  it('wakes at the earliest next check, at the quota reset while it holds, never sooner than the floor, and not with no repo', () => {
    expect(nextWake(pv(), NOW)).toBe(30_000);
    expect(nextWake(pv({ heldUntil: at(600_000) }), NOW)).toBe(600_000);
    expect(nextWake(pv({ repos: [{ repo: 'a/x', nextAt: at(-60_000), running: 0 }] }), NOW)).toBe(WAKE_MIN_MS);
    expect(nextWake({ repos: [], budget: {} }, NOW)).toBeUndefined();
  });
});

let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });

describe('the polling route', () => {
  // @req FR:reactor/github-connection/poll.view
  it('answers the last and next check of each repo and the budget, and only to GET', async () => {
    const empty: QueueList = { v: 1, at: '', user: 'u', rows: [], stalled: 0, hidden: 0 } as QueueList;
    const view = pv({ budget: { graphql: { remaining: 2100, limit: 5000, resetAt: at(3_600_000) } } });
    host = await startHost({ store: createStore({ read: async () => empty, ttlMs: 60_000, now: Date.now }), port: 0, extras: { polling: () => view } });
    const base = `http://127.0.0.1:${host.port}`;
    const ok = await fetch(`${base}/api/polling`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual(view);
    expect((await fetch(`${base}/api/polling`, { method: 'POST' })).status).toBe(405);
  });
});
