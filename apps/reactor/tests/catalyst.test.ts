import { describe, expect, it } from 'vitest';
import type { Fetch } from '@xerilium/catalyst-queue/github';
import { createCatalyst } from '../src/host/catalyst';

const b64 = (s: string) => ({ content: Buffer.from(s).toString('base64') });
const pkg = (r: string) => JSON.stringify({ devDependencies: { '@xerilium/catalyst': r } });
const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/@xerilium/catalyst': { version: v } } });

function fake(routes: Record<string, unknown>) {
  const calls: { method: string; url: string }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ method: init.method, url });
    const hit = routes[url.replace('https://api.github.com', '')];
    return { ok: hit !== undefined, status: hit === undefined ? 404 : 200, json: async () => hit };
  };
  return { f, calls };
}

describe('Catalyst versions', () => {
  // @req FR:reactor/app/host.catalyst
  // @req FR:reactor/app/host.catalyst.version
  // @req FR:reactor/app/host.catalyst.private
  it('tells Catalyst repos from others, and reads the installed version, with reads only', async () => {
    const { f, calls } = fake({
      '/repos/o/a/contents/.xe/config/catalyst.json': b64('{}'), '/repos/o/a/contents/package.json': b64(pkg('^0.3.0')), '/repos/o/a/contents/package-lock.json': b64(lock('0.4.1')),
      '/repos/o/b/contents/.xe/config/catalyst.json': b64('{}'), '/repos/o/b/contents/package.json': b64('{}'),
    });
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: f });
    const v = await api.get(['o/a', 'o/b', 'o/c', 'bad name']);
    expect(v.current).toBe('0.4.2-dev');
    expect(v.repos).toEqual({ 'o/a': { catalyst: true, version: '0.4.1' }, 'o/b': { catalyst: true }, 'o/c': { catalyst: false } });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  // @req FR:reactor/app/host.catalyst.cache
  it('keeps each answer for ten minutes', async () => {
    const { f, calls } = fake({ '/repos/o/c/contents/.xe/config/catalyst.json': undefined });
    let t = 0;
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: f, now: () => t });
    await api.get(['o/c']);
    const n = calls.length;
    t = 9 * 60_000; await api.get(['o/c']);
    expect(calls.length).toBe(n);
    t = 11 * 60_000; await api.get(['o/c']);
    expect(calls.length).toBeGreaterThan(n);
  });
  // @req FR:reactor/app/install.update.check
  it('names a newer release, and nothing for the same or an older one', async () => {
    const newer = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.5.0', html_url: 'https://github.com/Xerilium/catalyst/releases/tag/v0.5.0' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: newer.f }).get([])).reactor).toEqual({ latest: '0.5.0', url: 'https://github.com/Xerilium/catalyst/releases/tag/v0.5.0' });
    const same = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.4.2', html_url: 'https://x' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: same.f }).get([])).reactor).toBeUndefined();
  });
  it('answers 401 with no sign-in', async () => {
    await expect(createCatalyst({ env: {}, current: '1.0.0', fetch: fake({}).f, token: async () => { throw new Error('No GitHub token.'); } }).get([])).rejects.toMatchObject({ status: 401 });
  });
});
