import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { CSP, startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const list: QueueList = { v: 1, at: '2026-12-17T10:00:00Z', user: 'octocat', rows: [], collections: [], hidden: 0 } as unknown as QueueList;
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });

/** A raw request, so a redirect and its cookie show as they are. */
const get = (port: number, path: string, cookie?: string) => new Promise<{ status: number; headers: Record<string, unknown> }>((ok, no) => {
  request({ host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}) } }, (res) => { res.resume(); res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers })); }).on('error', no).end();
});

describe('host secret', () => {
  // @req FR:reactor/queue-feed/private.session
  // @req FR:reactor/queue-feed/private.session.cookie
  it('answers the API only with the secret of this launch, taken once from the address into an HttpOnly cookie', async () => {
    host = await startHost({ store: createStore({ read: async () => list, ttlMs: 60_000, now: Date.now }), secret: 's3cret' });
    expect(host.entry).toBe(`${host.origin}/?k=s3cret`);
    expect((await get(host.port, '/api/queue')).status).toBe(401);
    expect((await get(host.port, '/api/queue', 'rx_session=nope')).status).toBe(401);
    const wrong = await get(host.port, '/?k=nope');
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const first = await get(host.port, '/?k=s3cret');
    expect(first.status).toBe(302);
    expect(first.headers.location).toBe('/');
    const cookie = String((first.headers['set-cookie'] as string[])[0]);
    expect(cookie).toMatch(/^rx_session=s3cret;/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect((await get(host.port, '/api/queue', 'a=1; rx_session=s3cret')).status).toBe(200);
  });
  // @req FR:reactor/queue-feed/private.session
  it('keeps the old behavior for a host with no secret, such as a test host', async () => {
    host = await startHost({ store: createStore({ read: async () => list, ttlMs: 60_000, now: Date.now }) });
    expect(host.entry).toBe(host.origin);
    expect((await get(host.port, '/api/queue')).status).toBe(200);
  });
});

describe('content policy', () => {
  // @req FR:reactor/app/host.csp.other
  it('allows no plugin, base, frame parent, or form target', () => {
    for (const d of ["object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"]) expect(CSP).toContain(d);
  });
});
