import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { isSettingKey, SETTING_KEYS } from '@xerilium/catalyst-queue/settings';
import { createPolicy } from '../src/host/policy';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const list: QueueList = { v: 1, at: 'a', user: 'me', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });

const tmp = () => mkdtempSync(join(tmpdir(), 'rx-pol-'));
const gh = (items: unknown[], seen: string[] = []) => (async (u: string, init: { headers: Record<string, string> }) => { seen.push(`${u} ${init.headers.Authorization}`); return { ok: true, status: 200, json: async () => ({ items }) }; }) as never;

/** A host over a temp dir with the given policy file content (none when undefined). */
async function boot(content?: Record<string, unknown>, opts: { reads?: () => void; fetch?: never; changed?: (c: { key: string; from: string; to: string }[]) => void } = {}) {
  const dir = tmp();
  const file = join(dir, 'reactor.json');
  if (content) writeFileSync(file, JSON.stringify(content));
  const read = vi.fn(async () => { opts.reads?.(); return list; });
  const store = createStore({ read, ttlMs: 60_000, now: Date.now });
  await store.get();
  read.mockClear();
  const env = { REACTOR_QUEUE_CONFIG: file, GITHUB_TOKEN: 'sekrit' };
  host = await startHost({ store, port: 0, extras: { policy: createPolicy({ appDir: dir, env, home: dir, store, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.changed ? { changed: opts.changed } : {}) }) } });
  return { dir, file, store, read, base: `http://127.0.0.1:${host.port}` };
}
const put = (base: string, body: unknown) => fetch(`${base}/api/policy`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('GET /api/policy', () => {
  // @req FR:reactor/queue-feed/edit.@http.get
  it('answers the file, the queue.* strings, and the repos with collection and excluded', async () => {
    const { base, file } = await boot({ 'queue.emoji': 'a/b=x;c/d=y', 'queue.collections': 'P=a', 'queue.exclude-repos': 'c/d', 'queue.minutes.approve': 4, 'other': 'z' });
    const body = await (await fetch(`${base}/api/policy`)).json();
    expect(body.file).toBe(file);
    expect(body.values).toEqual({ 'queue.emoji': 'a/b=x;c/d=y', 'queue.collections': 'P=a', 'queue.exclude-repos': 'c/d' });
    expect(body.repos).toEqual([{ repo: 'a/b', collection: 'P', excluded: false }, { repo: 'c/d', collection: 'c', excluded: true }]);
  });
  // @req FR:reactor/queue-feed/edit.@http.get
  it('answers empty values when there is no file', async () => {
    const { base } = await boot();
    expect((await (await fetch(`${base}/api/policy`)).json()).values).toEqual({});
  });
});

describe('PUT /api/policy', () => {
  // @req FR:reactor/queue-feed/edit.@http.put
  // @req FR:reactor/queue-feed/edit.keys
  // @req FR:reactor/queue-feed/edit.store
  it('saves the keys, keeps every other key, and answers the same shape as GET', async () => {
    const { base, file } = await boot({ 'queue.user': 'jo', 'queue.minutes.approve': 4, 'queue.focus': 'x/y' });
    const res = await put(base, { 'queue.exclude-repos': 'a/b', 'queue.names': 'x/y=Y' });
    expect(res.status).toBe(200);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toEqual({ 'queue.user': 'jo', 'queue.minutes.approve': 4, 'queue.focus': 'x/y', 'queue.exclude-repos': 'a/b', 'queue.names': 'x/y=Y' });
    const body = await res.json();
    expect(body.values).toEqual({ 'queue.exclude-repos': 'a/b', 'queue.names': 'x/y=Y' });
    expect(body.repos).toEqual([{ repo: 'a/b', collection: 'a', excluded: true }]);
  });
  // @req FR:reactor/queue-feed/edit.keys.reject
  it('answers 400 for an unknown key or a value that is not a string, and writes nothing', async () => {
    const { base, file } = await boot({ 'queue.user': 'jo' });
    expect((await put(base, { 'queue.user': 'x' })).status).toBe(400);
    expect((await put(base, { 'queue.names': 5 })).status).toBe(400);
    expect((await put(base, { 'queue.focus': 'x/y' })).status).toBe(400);
    expect((await put(base, ['queue.names'])).status).toBe(400);
    expect((await put(base, 'x')).status).toBe(400);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'queue.user': 'jo' });
  });
  // @req FR:reactor/queue-feed/edit.keys
  it('accepts and answers each key of the settings list', async () => {
    const { base } = await boot({});
    const res = await put(base, Object.fromEntries(SETTING_KEYS.map((k) => [k, k.includes('.model') ? 'sonnet' : k.includes('.effort') ? 'high' : 'v'])));
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()).values).sort()).toEqual([...SETTING_KEYS].sort());
  });
  // @req FR:reactor/sweep-driver/settings.card.model
  it('saves a model alias or id and an effort level, empty for the default, and refuses any other value with a plain message', async () => {
    const { base } = await boot({});
    expect((await put(base, { 'queue.agent.model': 'opus', 'queue.agent.model.review': 'claude-sonnet-4-5', 'queue.agent.effort': '', 'queue.agent.effort.sweep': 'xhigh' })).status).toBe(200);
    const bad = await put(base, { 'queue.agent.model.sweep': 'not a model; rm' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ message: 'not a model; rm is not a model alias or a model id. Use an alias such as sonnet, or an id such as claude-sonnet-4-5.' });
    const eff = await put(base, { 'queue.agent.effort': 'extreme' });
    expect(eff.status).toBe(400);
    expect((await eff.json()).message).toBe('extreme is not an effort level. Use low, medium, high, xhigh, max.');
  });
  // @req FR:reactor/sweep-driver/config.history
  it('tells each setting a save changed, with the old and the new value, and no setting it left as it was', async () => {
    const seen: { key: string; from: string; to: string }[][] = [];
    const { base } = await boot({ 'queue.agent.autoMin': '10', 'queue.names': 'a/b=B' }, { changed: (c) => seen.push(c) });
    expect((await put(base, { 'queue.agent.autoMin': '20', 'queue.names': 'a/b=B', 'queue.agent.cpu': '70' })).status).toBe(200);
    expect(seen).toEqual([[{ key: 'queue.agent.autoMin', from: '10', to: '20' }, { key: 'queue.agent.cpu', from: '', to: '70' }]]);
    await put(base, { 'queue.names': 'a/b=B' });
    expect(seen).toHaveLength(1);
    expect((await put(base, { 'queue.focus': 'x' })).status).toBe(400);
    expect(seen).toHaveLength(1);
  });
  // @req FR:reactor/queue-feed/edit.keys.one
  it('accepts every key that the Settings window or Host names, except the keys only the file sets', async () => {
    // Keys that Host reads from the file but that no window saves: labels, file names, and old keys.
    const fileOnly = ['queue.ignore', 'queue.label.autopilot', 'queue.projects', 'queue.project-icons', 'queue.agent.manager.repo', 'queue.json'];
    const root = join(__dirname, '..', '..', '..');
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(d, e.name)] : []));
    const named = (d: string) => new Set(walk(join(root, d)).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/['"`](queue\.[a-zA-Z][\w.-]*)['"`]/g)].map((m) => m[1]!)));
    const ui = named('packages/ui/src');
    const host = named('apps/reactor/src');
    expect(ui.size).toBeGreaterThan(10);
    expect([...ui, ...host].filter((k) => !isSettingKey(k) && !fileOnly.includes(k))).toEqual([]);
    // The Settings window saves its keys through the list, so the list holds each one it names.
    expect([...ui].filter((k) => !isSettingKey(k) && k !== 'queue.ignore')).toEqual([]);
  });
  // @req FR:reactor/queue-feed/edit.store.new
  // @req FR:reactor/queue-feed/edit.store.path
  it('creates .xe/config/reactor.json in the home folder of the user when no file exists', async () => {
    const dir = tmp();
    const store = createStore({ read: async () => list, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store, port: 0, extras: { policy: createPolicy({ appDir: join(dir, 'app'), env: {}, home: dir, store }) } });
    const res = await put(`http://127.0.0.1:${host.port}`, { 'queue.exclude-repos': 'a/b' });
    expect(res.status).toBe(200);
    const want = join(dir, '.xe', 'config', 'reactor.json');
    expect(JSON.parse(readFileSync(want, 'utf8'))).toEqual({ 'queue.exclude-repos': 'a/b' });
    expect((await res.json()).file).toBe(want);
  });
  // @req FR:reactor/queue-feed/edit.store
  it('writes the one user-level .xe/config/reactor.json, and leaves a project file alone', async () => {
    const dir = tmp();
    const home = tmp();
    const f = join(home, '.xe', 'config', 'reactor.json');
    mkdirSync(join(home, '.xe', 'config'), { recursive: true });
    writeFileSync(f, '{"keep":"me"}');
    const proj = join(dir, '.xe', 'config', 'reactor.json');
    mkdirSync(join(dir, '.xe', 'config'), { recursive: true });
    writeFileSync(proj, '{"project":1}');
    const app = join(dir, 'apps', 'reactor');
    mkdirSync(app, { recursive: true });
    const store = createStore({ read: async () => list, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store, port: 0, extras: { policy: createPolicy({ appDir: app, env: {}, home, store }) } });
    await put(`http://127.0.0.1:${host.port}`, { 'queue.exclude-repos': 'a/b' });
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ keep: 'me', 'queue.exclude-repos': 'a/b' });
    expect(readFileSync(proj, 'utf8')).toBe('{"project":1}');
  });
  // @req FR:reactor/queue-feed/edit.keys.legacy
  it('answers the old project keys as collection keys, and drops them when it saves the new ones', async () => {
    const { base, file } = await boot({ 'queue.projects': 'Old=a', 'queue.project-icons': 'Old=🧊' });
    const got = await (await fetch(`${base}/api/policy`)).json();
    expect(got.values).toEqual({ 'queue.collections': 'Old=a', 'queue.collection-icons': 'Old=🧊' });
    await put(base, { 'queue.collections': 'New=a' });
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toEqual({ 'queue.collections': 'New=a', 'queue.project-icons': 'Old=🧊' });
  });
  // @req FR:reactor/queue-feed/edit.keys.ignore
  it('keeps an old queue.ignore key in the file, shows no value for it, and rejects it in a save', async () => {
    const { base, file } = await boot({ 'queue.ignore': 'a/b', 'queue.names': 'x/y=Y' });
    expect((await (await fetch(`${base}/api/policy`)).json()).values).toEqual({ 'queue.names': 'x/y=Y' });
    expect((await put(base, { 'queue.ignore': 'c/d' })).status).toBe(400);
    await put(base, { 'queue.names': 'z/z=Z' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'queue.ignore': 'a/b', 'queue.names': 'z/z=Z' });
  });
  // @req FR:reactor/queue-feed/edit.store.atomic
  it('leaves no temp file after a save', async () => {
    const { base, dir } = await boot({});
    await put(base, { 'queue.exclude-repos': 'a/b' });
    expect(readdirSync(dir)).toEqual(['reactor.json']);
  });
  // @req FR:reactor/queue-feed/edit.live
  // @req FR:reactor/queue-feed/edit.live.read
  // @req FR:reactor/queue-feed/edit.live.event
  it('starts a read at once and sends a change event after a save', async () => {
    const { base, read, store } = await boot({});
    let events = 0;
    store.subscribe(() => { events++; });
    await put(base, { 'queue.exclude-repos': 'a/b' });
    await vi.waitFor(() => { expect(read).toHaveBeenCalledTimes(1); expect(events).toBeGreaterThan(0); });
  });
  // @req FR:reactor/queue-feed/private.origin
  it('rejects a foreign Host header', async () => {
    const { base } = await boot({});
    const res = await fetch(`${base}/api/policy`, { headers: { Origin: 'http://evil.test' } });
    expect(res.status).toBe(403);
  });
});

describe('GET /api/policy/search', () => {
  // @req FR:reactor/queue-feed/edit.@http.search
  // @req FR:reactor/queue-feed/edit.search.private
  it('answers up to 20 owner/repo names, read-only, with no token in the response', async () => {
    const seen: string[] = [];
    const items = Array.from({ length: 30 }, (_, i) => ({ full_name: `o/r${i}` }));
    const { base } = await boot({}, { fetch: gh(items, seen) });
    const res = await fetch(`${base}/api/policy/search?q=foo`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toHaveLength(20);
    expect(text).not.toContain('sekrit');
    expect([...res.headers.values()].join(' ')).not.toContain('sekrit');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('/search/repositories?q=foo');
  });
  // @req FR:reactor/queue-feed/edit.@http.search
  it('answers an empty list for an empty q and 405 for a write', async () => {
    const { base } = await boot({}, { fetch: gh([]) });
    expect(await (await fetch(`${base}/api/policy/search`)).json()).toEqual([]);
    expect((await fetch(`${base}/api/policy/search?q=x`, { method: 'POST' })).status).toBe(405);
  });
});

describe('the switch and the preflight', () => {
  const boot2 = async (ok: boolean) => {
    const dir = tmp();
    const file = join(dir, 'reactor.json');
    const store = createStore({ read: vi.fn(async () => list), ttlMs: 60_000, now: Date.now });
    await store.get();
    const preflight = async () => ({ ok, checks: [{ id: 'auth', ok, reason: 'Claude Code is not signed in.' }] });
    host = await startHost({ store, port: 0, extras: { preflight, policy: createPolicy({ appDir: dir, env: { REACTOR_QUEUE_CONFIG: file }, home: dir, store }) } });
    return { file, base: `http://127.0.0.1:${host.port}` };
  };
  // @req FR:reactor/sweep-driver/preflight.block
  it('refuses to save the switch as on while a required check fails, and says why', async () => {
    const { base, file } = await boot2(false);
    const res = await put(base, { 'queue.agent.auto': 'true' });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain('not signed in');
    expect(existsSync(file)).toBe(false);
  });
  // @req FR:reactor/sweep-driver/preflight.block
  it('saves the switch as off, and as on once the checks pass', async () => {
    const bad = await boot2(false);
    expect((await put(bad.base, { 'queue.agent.auto': 'false' })).status).toBe(200);
    await host?.close();
    const good = await boot2(true);
    expect((await put(good.base, { 'queue.agent.auto': 'true' })).status).toBe(200);
  });
});
