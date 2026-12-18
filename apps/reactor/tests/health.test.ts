import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { repoHealth } from '../src/host/health';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const list: QueueList = { v: 1, at: 'a', user: 'me', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });

const view = { current: '1.0.0', repos: { 'o/cat': { catalyst: true }, 'o/cat2': { catalyst: true }, 'o/plain': { catalyst: false }, 'o/plain2': { catalyst: false } } };

describe('repo health', () => {
  // @req FR:reactor/app/host.health
  // @req FR:reactor/app/host.health.fix
  it('counts and lists the Catalyst repos and the other repos with no Autopilot label', () => {
    expect(repoHealth(view, ['O/CAT', 'o/plain'])).toEqual({
      catalyst: { repos: 2, missing: 1, noAutopilot: ['o/cat'], fix: 'init' },
      other: { repos: 2, missing: 1, noAutopilot: ['o/plain'] },
    });
    expect(repoHealth({ current: '', repos: {} }, ['o/x'])).toEqual({ catalyst: { repos: 0, missing: 0, noAutopilot: [], fix: 'init' }, other: { repos: 0, missing: 0, noAutopilot: [] } });
  });
  // @req FR:reactor/app/host.health.@http
  it('answers GET /api/repos/health from the Catalyst and the Autopilot answers', async () => {
    const store = createStore({ read: async () => list, ttlMs: 60_000, now: Date.now });
    const asked: string[][] = [];
    host = await startHost({ store, port: 0, extras: {
      catalyst: { get: async (repos) => { asked.push(repos); return view; } },
      autopilot: { get: async (repos) => { asked.push(repos); return { missing: repos.filter((r) => r !== 'o/cat2' && r !== 'o/plain2'), label: { name: 'autopilot', color: 'x', description: 'y' } }; }, available: async () => true, enable: async () => { throw new Error('no'); } },
    } });
    const base = `http://127.0.0.1:${host.port}`;
    const res = await fetch(`${base}/api/repos/health?repos=o/cat,o/cat2,o/plain,o/plain2`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ catalyst: { repos: 2, missing: 1, noAutopilot: ['o/cat'], fix: 'init' }, other: { repos: 2, missing: 1, noAutopilot: ['o/plain'] } });
    expect(asked).toEqual([['o/cat', 'o/cat2', 'o/plain', 'o/plain2'], ['o/cat', 'o/cat2', 'o/plain', 'o/plain2']]);
    expect((await fetch(`${base}/api/repos/health`, { method: 'POST' })).status).toBe(405);
  });
});
