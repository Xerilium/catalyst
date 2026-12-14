import { describe, expect, it } from 'vitest';
import { loadPolicy, readQueue, repoList, searchRepos } from '../src/read';
import type { Fetch } from '../src/github';
import type { ReadStep } from '../src/schema';

describe('readQueue', () => {
  // @req FR:reactor/github-connection/step.report
  // @req FR:reactor/github-connection/step.report.order
  it('reports signing in first, then the list steps', async () => {
    const f: Fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.endsWith('/user') ? { login: 'me' } : url.includes('/search/issues') ? { total_count: 0, items: [] } : { data: { nodes: [] } }) });
    const io = { fetch: f, env: { GITHUB_TOKEN: 'x' }, now: () => new Date(), readFile: () => '{}' };
    const steps: ReadStep[] = [];
    await readQueue(io, loadPolicy(undefined, io), (s) => steps.push(s));
    expect(steps[0]).toEqual({ step: 'signin' });
    expect(steps[1]).toEqual({ step: 'list', owner: 'me', n: 1, of: 3 });
  });
});

describe('repoList', () => {
  // @req FR:reactor/queue/policy.repos
  it('lists the known repos with their project and the excluded flag, less the ignored ones', () => {
    const io = { readFile: () => JSON.stringify({ 'queue.emoji': 'a/b=x;a/skip=y;c/d=z', 'queue.projects': 'P=a', 'queue.ignore': 'a/skip', 'queue.exclude-repos': 'c/d, e/f' }) };
    expect(repoList(loadPolicy('f', io))).toEqual([
      { repo: 'a/b', project: 'P', excluded: false },
      { repo: 'c/d', project: 'c', excluded: true },
      { repo: 'e/f', project: 'e', excluded: true },
    ]);
  });
});

describe('searchRepos', () => {
  const f = (items: unknown[], seen: string[] = []): Fetch => async (url, init) => { seen.push(`${init.method} ${url} ${init.headers.Authorization}`); return { ok: true, status: 200, json: async () => ({ items }) }; };
  const io = (fetch: Fetch) => ({ fetch, env: { GITHUB_TOKEN: 'secret' }, now: () => new Date(), readFile: () => '{}' });
  // @req FR:reactor/queue-feed/edit.search.private
  it('answers up to 20 owner/repo names from a read-only search, with no token in them', async () => {
    const seen: string[] = [];
    const items = Array.from({ length: 30 }, (_, i) => ({ full_name: `o/r${i}`, private: false }));
    const out = await searchRepos(io(f(items, seen)), 'foo bar');
    expect(out).toHaveLength(20);
    expect(out[0]).toBe('o/r0');
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^GET https:\/\/api\.github\.com\/search\/repositories\?q=foo%20bar/);
  });
  // @req FR:reactor/queue-feed/edit.@http.search
  it('answers nothing for an empty query without calling GitHub', async () => {
    const seen: string[] = [];
    expect(await searchRepos(io(f([], seen)), '  ')).toEqual([]);
    expect(seen).toEqual([]);
  });
});
