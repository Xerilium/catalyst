import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { CSP, startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';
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

describe('autopilot route', () => {
  const LABEL = { name: 'Status: 🤖 Autopilot', color: '000000', description: 'AI drives this PR to merge, asking you only for decisions' };
  // @req FR:reactor/app/host.autopilot
  // @req FR:reactor/app/host.autopilot.@http
  it('answers the repos without the label and creates it on a POST, through the page host', async () => {
    const get = vi.fn(async (repos: string[]) => ({ missing: repos.filter((r) => r === 'o/off'), label: LABEL }));
    const enable = vi.fn(async (repo: string) => ({ repo, label: LABEL, created: true }));
    const h = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { autopilot: { get, enable, attach: async () => ({ added: true, label: 'x' }), available: async () => true } } });
    host = h;
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    const page = httpHost();
    expect(await page.autopilot!(['o/on', 'o/off'])).toEqual({ missing: ['o/off'], label: LABEL });
    expect(get).toHaveBeenCalledWith(['o/on', 'o/off']);
    expect(await page.enableAutopilot!('o/off')).toEqual({ repo: 'o/off', label: LABEL, created: true });
    expect(enable).toHaveBeenCalledWith('o/off');
    expect((await real(url(h, '/api/autopilot'), { method: 'DELETE' })).status).toBe(405);
  });
  // @req FR:reactor/app/host.autopilot.@http
  it('throws the host message when the create fails', async () => {
    const { ActionError } = await import('../src/host/actions');
    const h = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { autopilot: { get: async () => ({ missing: [], label: LABEL }), attach: async () => ({ added: true, label: "x" }), available: async () => true, enable: async () => { throw new ActionError(403, 'GitHub says this sign-in cannot do that here.'); } } } });
    host = h;
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    await expect(httpHost().enableAutopilot!('o/off')).rejects.toThrow('GitHub says this sign-in cannot do that here.');
  });
  it('answers 404 with no autopilot extra, serves the Focus routes, and rejects a foreign Host header', async () => {
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0 });
    expect((await fetch(url(host, '/api/autopilot'))).status).toBe(404);
    expect(await (await fetch(url(host, '/api/focus'))).json()).toEqual({ on: false });
    expect(await raw(host, { host: 'evil.test' }, '/api/autopilot')).toBe(403);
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
    expect(CSP).toBe("default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    // @req FR:reactor/app/host.csp.scripts
    expect(CSP).not.toMatch(/script-src|unsafe-eval/);
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("font-src 'self' data:");
  });
  /**
   * @req FR:reactor/queue-feed/private.loopback
   * @req FR:reactor/release/trust.calls.loopback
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
  // @req FR:reactor/queue-feed/fresh.@http.refresh.result
  it('refreshes on POST /api/refresh and answers what the read did', async () => {
    let n = 0;
    const h = await start(async () => { n++; return golden; });
    await fetch(url(h, '/api/queue'));
    const res = await fetch(url(h, '/api/refresh'), { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'current', added: 0, changed: 0, removed: 0 });
    expect(n).toBe(2);
  });
  // @req FR:reactor/sweep-driver/queue.refresh
  it('rebuilds the queue after a Refresh read the list', async () => {
    const order: string[] = [];
    host = await startHost({ store: createStore({ read: async () => { order.push('read'); return golden; }, ttlMs: 60_000, now: Date.now }), port: 0, extras: { refreshQueue: async () => { order.push('queue'); } } });
    await fetch(url(host, '/api/refresh'), { method: 'POST' });
    expect(order).toEqual(['read', 'queue']);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.view
  it('passes the PRs in view of a refresh to the store, and drops keys that are not PRs', async () => {
    const seen: (string[] | undefined)[] = [];
    const store = createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store: { ...store, refreshed: async (v?: string[]) => { seen.push(v); return { state: 'current', readAt: new Date(0).toISOString(), added: 0, changed: 0, removed: 0 }; } }, port: 0 });
    const h = host;
    await fetch(url(h, '/api/refresh'), { method: 'POST', body: JSON.stringify({ view: ['o/r#1', 'bad', 7] }) });
    await fetch(url(h, '/api/refresh'), { method: 'POST' });
    expect(seen).toEqual([['o/r#1'], undefined]);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.view
  it('passes the selected milestones of a refresh to the store', async () => {
    const seen: unknown[] = [];
    const store = createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store: { ...store, refreshed: async (v?: string[], m?: string[]) => { seen.push([v, m]); return { state: 'current', readAt: new Date(0).toISOString(), added: 0, changed: 0, removed: 0 }; } }, port: 0 });
    await fetch(url(host, '/api/refresh'), { method: 'POST', body: JSON.stringify({ view: ['o/r#1'], milestones: ['v1', 7, ''] }) });
    expect(seen).toEqual([[['o/r#1'], ['v1']]]);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.cap.answer
  it('answers capped with the age of the last read when a refresh comes too soon', async () => {
    let n = 0;
    host = await startHost({ store: createStore({ read: async () => { n++; return golden; }, ttlMs: 60_000, now: Date.now, refreshCapMs: 60_000 }), port: 0 });
    await fetch(url(host, '/api/queue'));
    const body = await (await fetch(url(host, '/api/refresh'), { method: 'POST' })).json() as { state: string; ageMs: number };
    expect(body.state).toBe('capped');
    expect(body.ageMs).toBeGreaterThanOrEqual(0);
    expect(n).toBe(1);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.limited
  it('answers limited with the reset time while a rate limit holds, and does not hide it as a 204', async () => {
    let n = 0;
    const reset = new Date(Date.now() + 600_000);
    host = await startHost({ store: createStore({ read: async () => { if (++n > 1) throw Object.assign(new Error('GitHub rate limit reached.'), { resetAt: reset }); return golden; }, ttlMs: 60_000, now: Date.now }), port: 0 });
    await fetch(url(host, '/api/queue'));
    const res = await fetch(url(host, '/api/refresh'), { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'limited', limitedUntil: reset.toISOString() });
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.error
  it('answers a failed refresh with 502, the message, and the reset time of a rate limit', async () => {
    const reset = new Date(Date.now() + 600_000);
    host = await startHost({ store: createStore({ read: async () => { throw Object.assign(new Error('GitHub rate limit reached.'), { resetAt: reset }); }, ttlMs: 60_000, now: Date.now }), port: 0 });
    const res = await fetch(url(host, '/api/refresh'), { method: 'POST' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ message: 'GitHub rate limit reached.', resetAt: reset.toISOString() });
    host = await (async () => { await host!.close(); return startHost({ store: createStore({ read: async () => { throw new Error('GitHub rejected your sign-in.'); }, ttlMs: 60_000, now: Date.now }), port: 0 }); })();
    const bad = await fetch(url(host, '/api/refresh'), { method: 'POST' });
    expect(bad.status).toBe(502);
    expect((await bad.json() as { message: string }).message).toContain('sign-in');
  });
  // @req FR:reactor/queue-feed/fresh.log.@http
  it('opens and reveals the log on POST, and takes no other method', async () => {
    const reveal = vi.fn(); const open = vi.fn();
    const log = { write: () => undefined, path: '/home/me/.xe/reactor/logs/reactor.log', reveal, open };
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { log } });
    expect((await fetch(url(host, '/api/log/open'), { method: 'POST' })).status).toBe(204);
    expect((await fetch(url(host, '/api/log/reveal'), { method: 'POST' })).status).toBe(204);
    expect(open).toHaveBeenCalledOnce();
    expect(reveal).toHaveBeenCalledOnce();
    expect((await fetch(url(host, '/api/log/reveal'))).status).toBe(405);
    expect((await fetch(url(host, '/api/log'))).status).toBe(404);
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
    const view = { source: 'gh', picked: 'auto', order: ['env', 'gh'], sources: [] };
    const pick = vi.fn(async () => ({ ...view, picked: 'gh' }));
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { account: { get: async () => view as never, pick: pick as never } } });
    expect(await (await fetch(url(host, '/api/account'))).json()).toEqual(view);
    const put = await fetch(url(host, '/api/account'), { method: 'PUT', body: JSON.stringify({ source: 'gh' }) });
    expect(put.status).toBe(200);
    expect(pick).toHaveBeenCalledWith('gh');
  });
});

describe('feedback', () => {
  // @req FR:reactor/app/host.feedback
  it('creates an issue in the Catalyst repo with no label, and answers its number and link, or the reason in plain words', async () => {
    const { createFeedback } = await import('../src/host/feedback');
    const calls: string[][] = [];
    const ok = createFeedback(async (_c, a) => { calls.push(a); return { code: 0, out: 'https://github.com/Xerilium/catalyst/issues/450\n', err: '' }; });
    expect(await ok({ title: 'fix(reactor): Thing', body: 'Body' })).toEqual({ number: 450, url: 'https://github.com/Xerilium/catalyst/issues/450' });
    expect(calls[0]).toEqual(['issue', 'create', '-R', 'Xerilium/catalyst', '--title', 'fix(reactor): Thing', '--body', 'Body']);
    expect(calls[0]).not.toContain('--label');
    await expect(createFeedback(async () => ({ code: 1, out: '', err: 'To get started with GitHub CLI, please run: gh auth login' }))({ title: 't', body: '' })).rejects.toThrow('GitHub is not signed in. Sign in with the GitHub CLI and try again.');
    await expect(ok({ title: ' ', body: '' })).rejects.toThrow('Write a title');
    const record = vi.fn();
    const feedback = vi.fn(async () => ({ number: 7, url: 'https://github.com/Xerilium/catalyst/issues/7' }));
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { feedback, history: { record, bind: () => undefined, begin: () => () => undefined } } });
    const r = await fetch(url(host, '/api/feedback'), { method: 'POST', body: JSON.stringify({ title: 'a', body: 'b' }) });
    expect(await r.json()).toEqual({ number: 7, url: 'https://github.com/Xerilium/catalyst/issues/7' });
    expect(feedback).toHaveBeenCalledWith({ title: 'a', body: 'b' });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ key: 'feedback', action: 'feedback', outcome: 'done', items: ['https://github.com/Xerilium/catalyst/issues/7'] }));
    const bad = await fetch(url(host, '/api/feedback'), { method: 'POST', body: JSON.stringify({ title: 'a' }) });
    expect(bad.status).toBe(200);
    feedback.mockRejectedValueOnce(new Error('GitHub did not create the issue.'));
    const fail = await fetch(url(host, '/api/feedback'), { method: 'POST', body: '{"title":"a","body":"b"}' });
    expect(fail.status).toBe(502);
    expect(await fail.json()).toEqual({ message: 'GitHub did not create the issue.' });
    expect(record).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'feedback', outcome: 'failed', cause: 'GitHub did not create the issue.' }));
  });
});

describe('upgrade progress', () => {
  // @req FR:reactor/app/host.upgrade.progress
  it('says each step of an upgrade with Autopilot: upgrading, adding the label, then done, and failed with the note when the repo has no label', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((ok) => { release = ok; });
    const upgrade = vi.fn(async () => ({ number: 9, url: 'https://x/pull/9', branch: 'b' }));
    const attach = vi.fn(async (_r: string, n: number) => { await gate; return n === 5 ? { added: false, label: 'Autopilot', note: 'o/q has no Autopilot label.' } : { added: true, label: 'Autopilot' }; });
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { install: { upgrade, install: vi.fn(), can: vi.fn() } as never, autopilot: { attach } as never, catalyst: { get: async () => ({}) } as never } });
    const h = host!;
    const progress = async (repo: string) => (await (await fetch(url(h, `/api/catalyst/progress?repo=${encodeURIComponent(repo)}`))).json()) as { step: string; number?: number; note?: string };
    expect(await progress('o/r')).toEqual({ repo: 'o/r', step: 'idle' });
    const pending = fetch(url(h, '/api/catalyst/upgrade'), { method: 'POST', body: JSON.stringify({ repo: 'o/r', version: '1.2.3', autopilot: true }) });
    await vi.waitFor(async () => expect(await progress('o/r')).toMatchObject({ step: 'autopilot', number: 9 }));
    release();
    await pending;
    expect(await progress('O/R')).toMatchObject({ step: 'done', number: 9 });
    // A label added on its own reports the same steps, and a missing label fails with its note.
    const none = await fetch(url(h, '/api/catalyst/autopilot'), { method: 'POST', body: JSON.stringify({ repo: 'o/q', number: 5 }) });
    expect(none.status).toBe(409);
    expect(await progress('o/q')).toMatchObject({ step: 'failed', note: 'o/q has no Autopilot label.' });
  });
});

describe('upgrade routes', () => {
  /**
   * @req FR:reactor/app/host.upgrade.options
   * @req FR:reactor/app/host.upgrade.autopilot
   * @req FR:reactor/app/host.upgrade.check
   */
  it('passes the mode, adds the label after the PR opens and names a repo with none, checks the branch, and adds the label on request', async () => {
    const upgrade = vi.fn(async () => ({ number: 9, url: 'https://x/pull/9', branch: 'b' }));
    const attach = vi.fn(async (_r: string, n: number) => (n === 9 ? { added: false, label: 'Autopilot', note: 'o/r has no Autopilot label.' } : { added: true, label: 'Autopilot' }));
    const upgradeCheck = vi.fn(async () => ({ branch: 'b', targetsLatest: true, version: '1.2.3' }));
    host = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { install: { upgrade, install: vi.fn(), can: vi.fn() } as never, autopilot: { attach } as never, catalyst: { get: vi.fn(), upgradeCheck } as never } });
    const h = host!;
    const post = (p: string, body: unknown) => fetch(url(h, p), { method: 'POST', body: JSON.stringify(body) });
    const r = await post('/api/catalyst/upgrade', { repo: 'o/r', version: '1.2.3', autopilot: true, mode: 'reset' });
    expect(upgrade).toHaveBeenCalledWith({ repo: 'o/r', version: '1.2.3', mode: 'reset' });
    expect(await r.json()).toMatchObject({ number: 9, autopilot: { added: false, note: 'o/r has no Autopilot label.' } });
    await post('/api/catalyst/upgrade', { repo: 'o/r', version: '1.2.3' });
    expect(attach).toHaveBeenCalledTimes(1);
    expect(await (await fetch(url(h, '/api/catalyst/upgrade-check?repo=o%2Fr'))).json()).toEqual({ branch: 'b', targetsLatest: true, version: '1.2.3' });
    expect(upgradeCheck).toHaveBeenCalledWith('o/r');
    expect((await post('/api/catalyst/autopilot', { repo: 'o/r', number: 4 })).status).toBe(200);
    expect(attach).toHaveBeenLastCalledWith('o/r', 4);
    const none = await post('/api/catalyst/autopilot', { repo: 'o/r', number: 9 });
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ message: 'o/r has no Autopilot label.' });
    // Model and effort do not reach a cloud run.
    expect(await (await fetch(url(h, '/api/ai-settings'))).json()).toMatchObject({ cloud: false });
  });
});

describe('install and upgrade routes', () => {
  /**
   * @req FR:reactor/app/host.install.branch
   * @req FR:reactor/app/host.install.error
   */
  it('passes the branch mode through, and gives the page the details, the code, and the open pull request of a failure', async () => {
    const { ActionError } = await import('../src/host/actions');
    const upgrade = vi.fn(async () => { throw new ActionError(409, 'A PR is already open.', { code: 'pr-open', branch: 'b', pr: { number: 9, url: 'https://x/pull/9' }, details: 'raw' }); });
    const install = vi.fn(async () => ({ number: 7, url: 'https://x/pull/7', branch: 'b-2' }));
    const h = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { install: { install, upgrade, can: async () => ({ ok: true }) } } });
    host = h;
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    const page = httpHost();
    await page.installCatalyst!({ repo: 'acme/web', platform: ['claude'], branch: 'new' });
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ repo: 'acme/web', branch: 'new' }));
    const e = await page.upgradeCatalyst!({ repo: 'acme/web', version: '1.2.3', mode: 'bogus' as never }).catch((x: unknown) => x);
    expect(upgrade).toHaveBeenCalledWith({ repo: 'acme/web', version: '1.2.3' });
    expect(e).toMatchObject({ message: 'A PR is already open.', code: 'pr-open', details: 'raw', pr: { number: 9 } });
  });
  /**
   * @req FR:reactor/app/host.install.pm
   * @req FR:reactor/app/host.install.inputs
   */
  it('answers the package manager of a repo, and passes the pick to an install and an upgrade', async () => {
    const install = vi.fn(async () => ({ number: 7, url: 'https://x/pull/7', branch: 'b' }));
    const upgrade = vi.fn(async () => ({ number: 8, url: 'https://x/pull/8', branch: 'c' }));
    const pm = vi.fn(async () => ({ pm: 'pnpm' as const, from: 'owner' as const }));
    const h = await startHost({ store: createStore({ read: async () => golden, ttlMs: 60_000, now: Date.now }), port: 0, extras: { install: { install, upgrade, can: async () => ({ ok: true }) }, catalyst: { get: async () => ({ current: '', repos: {} }), pm } } });
    host = h;
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    const page = httpHost();
    expect(await page.catalystPm!('acme/web')).toEqual({ pm: 'pnpm', from: 'owner' });
    expect(pm).toHaveBeenCalledWith('acme/web');
    await page.installCatalyst!({ repo: 'acme/web', platform: ['claude'], pm: 'bun' });
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ pm: 'bun' }));
    await page.upgradeCatalyst!({ repo: 'acme/web', version: '1.2.3', pm: 'yarn' } as never);
    expect(upgrade).toHaveBeenCalledWith({ repo: 'acme/web', version: '1.2.3', pm: 'yarn' });
  });
});

describe('anonymize route', () => {
  // @req FR:reactor/app/host.report.anonymize
  it('answers the text with tokens, emails, and home folders removed', async () => {
    const h = await start();
    const res = await fetch(url(h, '/api/anonymize'), { method: 'POST', body: JSON.stringify({ text: 'mail a.b@c.io token=ghp_abcdefghijklmnopqrstuvwxyz0123456789' }) });
    expect(await res.json()).toEqual({ text: 'mail [email] token=[redacted]' });
  });
});

describe('page anonymize', () => {
  // @req FR:reactor/app/host.report.anonymize
  it('sends the text through the host and answers the cleaned text', async () => {
    const h = await start();
    const real = fetch;
    vi.stubGlobal('fetch', (p: string, init?: RequestInit) => real(url(h, p), init));
    try { expect(await httpHost().anonymize!('mail a.b@c.io')).toBe('mail [email]'); } finally { vi.unstubAllGlobals(); }
  });
});

describe('ack route', () => {
  // @req FR:reactor/sweep-driver/ack.row
  it('clears the ack of a PR the owner saw, with a DELETE, and refuses any other method', async () => {
    const { ackStore } = await import('../src/host/acks');
    ackStore().set('o/r#7', 'Your comment was handled.');
    const h = await start();
    expect((await fetch(url(h, '/api/acks/o/r/7'), { method: 'GET' })).status).toBe(405);
    expect(ackStore().get('o/r#7')).toBeDefined();
    expect((await fetch(url(h, '/api/acks/o/r/7'), { method: 'DELETE' })).status).toBe(204);
    expect(ackStore().get('o/r#7')).toBeUndefined();
  });
});
