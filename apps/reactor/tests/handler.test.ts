import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { CSP, startHost, type RunningHost } from '../src/host/serve';
import { createActions } from '../src/host/actions';
import { createStore } from '../src/host/store';
import { hostActions } from '../src/host/queue';
import { httpHost } from '../src/renderer/host';

const golden: QueueList = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'packages', 'queue', 'tests', 'fixtures', 'boards', 'mixed.queue.json'), 'utf8'));
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; vi.unstubAllGlobals(); });

const start = async (read: () => Promise<QueueList> = async () => golden) => {
  host = await startHost({ store: createStore({ read, ttlMs: 60_000, now: Date.now }), port: 0 });
  return host;
};
// A raw request: `fetch` will not let a test set the Host header.
const raw = (h: RunningHost, headers: Record<string, string>, path = '/api/queue') => new Promise<number>((ok) => { request({ host: '127.0.0.1', port: h.port, path, headers }, (res) => { res.resume(); ok(res.statusCode ?? 0); }).end(); });
const url = (h: RunningHost, p: string) => `http://127.0.0.1:${h.port}${p}`;

describe('status route', () => {
  // @req FR:reactor/queue-feed/fresh.@http.status
  // @req FR:reactor/queue-feed/fresh.@http.status.own
  it('serves the step and the own-repos flag as JSON', async () => {
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now, ownOnly: true }), port: 0 });
    const res = await fetch(url(host, '/api/status'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ownOnly: true });
  });
  // @req FR:reactor/queue-feed/fresh.@http.status
  it('rejects a foreign Host header like the other routes', async () => {
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0 });
    expect(await raw(host, { host: 'evil.test' }, '/api/status')).toBe(403);
  });
});

describe('focus route', () => {
  // @req FR:reactor/app/host.focus
  // @req FR:reactor/app/host.focus.@http
  it('serves the focus repos as a JSON list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-'));
    const actions = createActions({ file: join(dir, 'a.json'), focus: () => ['o/focus'] });
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { actions } });
    const res = await fetch(url(host, '/api/focus'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(['o/focus']);
    expect((await fetch(url(host, '/api/focus'), { method: 'POST' })).status).toBe(405);
  });
  // @req FR:reactor/app/host.focus
  // @req FR:reactor/app/host.focus.@http
  it('carries queue.focus from the policy file through /api/focus to the page host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-'));
    const cfg = join(dir, 'reactor.json');
    writeFileSync(cfg, JSON.stringify({ 'queue.focus': 'Org-A/Spec_Repo, o/tool' }));
    const actions = hostActions(dir, { REACTOR_QUEUE_CONFIG: cfg });
    const h = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { actions } });
    host = h;
    // The page uses relative routes, so point them at the running host.
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    const page = httpHost();
    expect(page.focusRepos!()).toEqual([]);
    await page.queue();
    expect(page.focusRepos!()).toEqual(['Org-A/Spec_Repo', 'o/tool']);
  });
  // @req FR:reactor/app/host.release
  // @req FR:reactor/app/host.release.@http
  it('serves the release repos as a JSON list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-'));
    const actions = createActions({ file: join(dir, 'a.json'), releaseRepos: () => ['o/rel'] });
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { actions } });
    const res = await fetch(url(host, '/api/release'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(['o/rel']);
    expect((await fetch(url(host, '/api/release'), { method: 'POST' })).status).toBe(405);
  });
  // @req FR:reactor/app/host.focus.@http
  it('rejects a foreign Host header', async () => {
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0 });
    expect(await raw(host, { host: 'evil.test' }, '/api/focus')).toBe(403);
  });
});

describe('host', () => {
  // @req FR:reactor/app/host.csp
  it('serves the page with a policy that allows its own files and data: fonts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-page-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, staticDir: dir });
    const policy = (await fetch(url(host, '/'))).headers.get('content-security-policy');
    expect(policy).toBe(CSP);
    /**
     * @req FR:reactor/app/host.csp.own
     * @req FR:reactor/app/host.csp.fonts
     * @req FR:reactor/app/host.csp.styles
     * @req FR:reactor/app/host.csp.other
     */
    expect(CSP).toBe("default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com");
    // @req FR:reactor/app/host.csp.scripts
    expect(CSP).not.toMatch(/script-src|unsafe-eval/);
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("font-src 'self' data:");
  });
  /**
   * @req FR:reactor/queue-feed/private.loopback
   * @req FR:reactor/queue-feed/fresh.@http
   * @req FR:reactor/queue-feed/fresh.@http.queue
   */
  it('listens on the loopback address only', async () => {
    const h = await start();
    expect((h.server.address() as AddressInfo).address).toBe('127.0.0.1');
  });
  // @req FR:reactor/queue-feed/fresh.output
  it('serves the queue as JSON', async () => {
    const h = await start();
    const res = await fetch(url(h, '/api/queue'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toEqual(golden);
  });
  // @req FR:reactor/queue-feed/fresh.error
  it('answers a failed first read with 502 and the readable message', async () => {
    const h = await start(async () => { throw new Error('No GitHub token. Set GITHUB_TOKEN or run `gh auth login`.'); });
    const res = await fetch(url(h, '/api/queue'));
    expect(res.status).toBe(502);
    expect((await res.json() as { message: string }).message).toContain('gh auth login');
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh
  it('refreshes on POST /api/refresh and says 204', async () => {
    let n = 0;
    const h = await start(async () => { n++; return golden; });
    await fetch(url(h, '/api/queue'));
    const res = await fetch(url(h, '/api/refresh'), { method: 'POST' });
    expect(res.status).toBe(204);
    expect(n).toBe(2);
  });
  // @req FR:reactor/queue-feed/private.origin
  it('rejects a foreign Host header', async () => {
    const h = await start();
    expect(await raw(h, { Host: 'evil.example' })).toBe(403);
  });
  it('rejects a foreign Origin header', async () => {
    const h = await start();
    const res = await fetch(url(h, '/api/queue'), { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });
  it('accepts its own Origin', async () => {
    const h = await start();
    const res = await fetch(url(h, '/api/queue'), { headers: { Origin: `http://127.0.0.1:${h.port}` } });
    expect(res.status).toBe(200);
  });
  // @req FR:reactor/queue-feed/private.write
  it('has no route that writes to GitHub', async () => {
    const h = await start();
    for (const m of ['PUT', 'PATCH', 'DELETE']) expect((await fetch(url(h, '/api/queue'), { method: m })).status).toBe(405);
    expect((await fetch(url(h, '/api/merge'), { method: 'POST' })).status).toBe(404);
  });
  // @req FR:reactor/queue-feed/private.token
  // @req FR:reactor/github-connection/auth.token.private
  it('never puts a token in a response', async () => {
    const h = await start();
    const res = await fetch(url(h, '/api/queue'));
    expect(JSON.stringify([...res.headers]) + (await res.text())).not.toMatch(/token|authorization/i);
  });
  // @req FR:reactor/queue-feed/fresh.@http.events
  // @req FR:reactor/queue-feed/fresh.events
  it('streams a change event after a refresh that changes the list', async () => {
    const lists = [golden, { ...golden, rows: golden.rows.slice(1) }];
    const h = await start(async () => lists.shift() ?? golden);
    const res = await fetch(url(h, '/api/events'));
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    await fetch(url(h, '/api/queue'));
    await fetch(url(h, '/api/refresh'), { method: 'POST' });
    let text = '';
    for (let i = 0; i < 5 && !text.includes('event: change'); i++) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(text).toContain('event: change');
  });
});

describe('host hardening', () => {
  it('survives a malformed URL and a foreign host on static routes', async () => {
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 1000, now: Date.now }), port: 0, staticDir: join(__dirname, '..') });
    const h = host;
    const get = (path: string, headers: Record<string, string> = {}) => new Promise<number>((ok) => { request({ host: '127.0.0.1', port: h.port, path, headers }, (res) => { res.resume(); ok(res.statusCode ?? 0); }).on('error', () => ok(0)).end(); });
    expect(await get('/%')).toBe(400);
    expect(await get('/package.json', { Host: 'evil.example' })).toBe(403);
    expect(await get('/package.json')).toBe(200);
  });
});

describe('account route', () => {
  // @req FR:reactor/github-connection/auth.account
  // @req FR:reactor/github-connection/auth.account.source
  it('serves the source and takes a pick', async () => {
    const view = { source: 'gh', picked: 'auto', order: ['GITHUB_TOKEN', 'gh'], sources: [] };
    const pick = vi.fn(async () => ({ ...view, picked: 'gh' }));
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { account: { get: async () => view as never, pick: pick as never } } });
    expect(await (await fetch(url(host, '/api/account'))).json()).toEqual(view);
    const put = await fetch(url(host, '/api/account'), { method: 'PUT', body: JSON.stringify({ source: 'gh' }) });
    expect(put.status).toBe(200);
    expect(pick).toHaveBeenCalledWith('gh');
  });
});
