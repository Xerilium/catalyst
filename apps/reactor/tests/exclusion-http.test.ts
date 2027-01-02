import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createPolicy } from '../src/host/policy';
import { exclusionGuard } from '../src/host/queue';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

/** The exclusions of the real policy file, with the case and the wildcard shapes a Settings save can write. */
const EXCLUDE = 'octocat/test-automation,acme-labs/acme-marketplace,Acme-Labs/Acme-Design,example-org/agreement,example-org/PRIME,example-org/alpha,example-org/alpha-proto,example-org/Agents,octocat/e2e-*';
const GONE = ['octocat/test-automation', 'acme-labs/acme-marketplace', 'acme-labs/acme-design', 'example-org/agreement', 'example-org/prime', 'example-org/alpha', 'example-org/alpha-proto', 'example-org/Agents', 'octocat/e2e-mvjnqrsq'];
const KEPT = ['acme-labs/hub', 'example-org/alpha-app', 'octocat/todo'];

const row = (repo: string, number: number): QueueRow => ({ url: `https://github.com/${repo}/pull/${number}`, repo, number, title: 't', action: 'approve', reason: 'r', minutes: 3, collection: 'Other', group: 'waiting' });
const url = (repo: string, n: number) => `https://github.com/${repo}/pull/${n}`;
/** A list built before the owner excluded the repos: it holds them in rows, live references, known repos, and the counts. */
const stale = (): QueueList => ({
  v: 1, at: '2026-12-16T23:43:10.175Z', user: 'octocat',
  rows: [...GONE.map((r, i) => (i % 2 ? r.toUpperCase() : r)), ...KEPT].map((r, i) => row(r, i + 1)),
  collections: ['Other'], repos: [...GONE, ...KEPT].map((repo) => ({ repo, collection: 'Other' })),
  pendingLive: [url('example-org/prime', 5), url('acme-labs/hub', 6)],
  stalled: 2, stalledPrs: [url('example-org/alpha', 7), url('acme-labs/hub', 8)],
  hidden: 2, hiddenPrs: [{ url: url('example-org/Agents', 9), why: 'draft' }, { url: url('octocat/todo', 10), why: 'others' }],
});

let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });
const api = async (h: RunningHost, path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${h.port}${path}`, init);
const repoOf = (u: string) => (/github\.com\/([^/]+\/[^/]+)\/pull/.exec(u)?.[1] ?? u).toLowerCase();
const names = (l: QueueList) => [...l.rows.map((r) => r.repo.toLowerCase()), ...(l.pendingLive ?? []).map(repoOf), ...(l.repos ?? []).map((r) => r.repo.toLowerCase()), ...(l.stalledPrs ?? []).map(repoOf), ...(l.hiddenPrs ?? []).map((h) => repoOf(h.url))];
const clean = (l: QueueList) => { for (const g of GONE) expect(names(l), g).not.toContain(g.toLowerCase()); };

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'rx-exh-'));
  const file = join(dir, 'reactor.json');
  writeFileSync(file, JSON.stringify({ 'queue.owners': 'octocat,example-org,acme-labs', 'queue.exclude-repos': EXCLUDE }));
  const env = { REACTOR_QUEUE_CONFIG: file } as NodeJS.ProcessEnv;
  return { dir, file, env, guard: exclusionGuard(dir, env) };
};

describe('GET /api/queue and the exclusions of the policy file', () => {
  // @req FR:reactor/queue-feed/fresh.exclude.saved
  // @req FR:reactor/queue/mine.excluded.apply
  // @req FR:reactor/queue/mine.excluded.apply.counts
  it('answers a saved list with no row, live reference, known repo, or counted PR of an excluded repo, in any case', async () => {
    const { guard } = setup();
    host = await startHost({ store: createStore({ read: async () => stale(), seed: stale(), ttlMs: 60_000, now: Date.now, guard }), port: 0 });
    const list = (await (await api(host, '/api/queue')).json()) as QueueList;
    clean(list);
    expect(list.rows.map((r) => r.repo)).toEqual(KEPT);
    expect(list.pendingLive).toEqual([url('acme-labs/hub', 6)]);
    expect(list.stalled).toBe(1);
    expect(list.stalledPrs).toEqual([url('acme-labs/hub', 8)]);
    expect(list.hidden).toBe(1);
  });
  // @req FR:reactor/queue-feed/fresh.exclude
  it('answers a fresh read, a manual refresh, and a list held for a rate limit the same way', async () => {
    const { guard } = setup();
    let reads = 0;
    const store = createStore({ read: async () => { reads++; if (reads === 3) throw Object.assign(new Error('limit'), { resetAt: new Date(Date.now() + 60_000) }); return stale(); }, ttlMs: 0, now: Date.now, guard });
    host = await startHost({ store, port: 0 });
    for (const [path, init] of [['/api/queue', undefined], ['/api/refresh', { method: 'POST' }], ['/api/queue', undefined]] as const) {
      await api(host, path, init as RequestInit | undefined);
      await store.idle();
    }
    await store.refresh().catch(() => undefined);
    const list = (await (await api(host, '/api/queue')).json()) as QueueList;
    expect(list.limitedUntil).toBeDefined();
    clean(list);
  });
  // @req FR:reactor/queue-feed/fresh.exclude.save
  it('applies a policy saved through /api/policy to the next answer, with no read', async () => {
    const { dir, env, guard } = setup();
    const store = createStore({ read: async () => stale(), seed: stale(), ttlMs: 60_000, now: Date.now, guard });
    host = await startHost({ store, port: 0, extras: { policy: createPolicy({ appDir: dir, env, home: dir, store }) } });
    const put = await api(host, '/api/policy', { method: 'PUT', body: JSON.stringify({ 'queue.exclude-repos': `${EXCLUDE},acme-labs/hub` }) });
    expect(put.status).toBe(200);
    const list = (await (await api(host, '/api/queue')).json()) as QueueList;
    expect(list.rows.map((r) => r.repo)).toEqual(['example-org/alpha-app', 'octocat/todo']);
    expect(list.pendingLive).toEqual([]);
  });
  // @req FR:reactor/queue-feed/fresh.exclude
  it('keeps a repo whose name only starts like an excluded one', async () => {
    const { guard } = setup();
    host = await startHost({ store: createStore({ read: async () => stale(), ttlMs: 60_000, now: Date.now, guard }), port: 0 });
    const list = (await (await api(host, '/api/queue')).json()) as QueueList;
    expect(list.rows.map((r) => r.repo)).toContain('example-org/alpha-app');
  });
});
