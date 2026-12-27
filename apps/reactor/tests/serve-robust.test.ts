import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });
const store = () => createStore({ read: async () => ({ v: 1, at: 't', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now });

describe('the host answers every request', () => {
  // @req FR:reactor/queue-feed/private.answer
  it('answers a page it cannot read with a plain 500, never an empty response', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-static-'));
    // A folder where the page should be: the read fails.
    mkdirSync(join(dir, 'index.html'));
    host = await startHost({ store: store(), staticDir: dir, port: 0 });
    const res = await fetch(`${host.origin}/`);
    expect(res.status).toBe(500);
    expect(await res.text()).toMatch(/could not read|Reactor/i);
  });

  // @req FR:reactor/queue-feed/private.answer
  it('answers a request whose handler throws with a plain 500 and keeps serving', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-static-'));
    const bad = createStore({ read: async () => { throw new Error('boom'); }, ttlMs: 1, now: Date.now });
    host = await startHost({ store: bad, staticDir: dir, port: 0, extras: { revision: () => { throw new Error('revision failed'); } } as never });
    const res = await fetch(`${host.origin}/api/queue`);
    expect([500, 502, 503]).toContain(res.status);
    const again = await fetch(`${host.origin}/api/queue`);
    expect(again.status).toBe(res.status);
  });
});
