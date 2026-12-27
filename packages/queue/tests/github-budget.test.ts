import { describe, expect, it } from 'vitest';
import { GitHub, readFactsLight, type Fetch } from '../src/github';

const item = (n: number) => ({ node_id: `N${n}`, html_url: `https://github.com/o/r/pull/${n}`, repository_url: 'https://api.github.com/repos/o/r', number: n, title: `T${n}`, user: { login: 'me' }, created_at: 'c', updated_at: 'u', body: '', labels: [], assignees: [], pull_request: {} });
const node = (n: number) => ({
  url: `https://github.com/o/r/pull/${n}`, number: n, title: `T${n}`, isDraft: false, createdAt: 'c', updatedAt: 'u', body: '', headRefOid: `sha${n}`, mergeable: 'MERGEABLE',
  repository: { nameWithOwner: 'o/r' }, author: { login: 'me' }, labels: { nodes: [] }, assignees: { nodes: [] }, reviewRequests: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] }, files: { nodes: [] },
});

/** A fake meter: the fetch counts each request by kind, so a test can state a budget. */
function metered(total: number) {
  const urls: string[] = [];
  const f: Fetch = async (url, init) => {
    urls.push(url);
    const json = async (): Promise<unknown> => {
      if (url.includes('/search/issues')) return { total_count: total, items: Array.from({ length: total }, (_, i) => item(i + 1)) };
      const m = /pulls\/(\d+)(\/reviews)?/.exec(url);
      if (m && m[2]) return [];
      if (m) return { draft: false, head: { sha: `sha${m[1]}` }, requested_reviewers: [], mergeable: true };
      if (url.endsWith('/graphql')) { const b = JSON.parse(init.body!) as { variables?: { ids?: string[] }; query: string }; return { data: { nodes: (b.variables?.ids ?? []).map((id) => node(Number(id.slice(1)))) } }; }
      if (url.includes('check-runs')) return { check_runs: [] };
      if (url.endsWith('/status')) return { statuses: [] };
      return {};
    };
    return { ok: true, status: 200, json };
  };
  const kinds = () => ({ search: urls.filter((u) => u.includes('/search/')).length, pulls: urls.filter((u) => /\/pulls\/\d+$/.test(u)).length, reviews: urls.filter((u) => u.endsWith('/reviews')).length, graphql: urls.filter((u) => u.endsWith('/graphql')).length, checks: urls.filter((u) => u.includes('check-runs')).length, total: urls.length });
  return { f, urls, kinds };
}

describe('the GitHub requests of one refresh', () => {
  // @req FR:reactor/github-connection/read.light
  it('asks for no URL twice in one refresh of 60 PRs', async () => {
    const m = metered(60);
    await readFactsLight(new GitHub('t', m.f, 0, new Map(), 0), 'me', ['o'], () => true);
    const dup = m.urls.filter((u, i) => m.urls.indexOf(u) !== i && !u.endsWith('/graphql'));
    expect(dup).toEqual([]);
  });
  // @req FR:reactor/github-connection/read.light
  it('reads no detail for a PR the filter drops: the cost of a refresh with nothing kept stays at at most three lists and one cheap read for each PR', async () => {
    const m = metered(60);
    await readFactsLight(new GitHub('t', m.f, 0, new Map(), 0), 'me', ['o'], () => false);
    const k = m.kinds();
    expect(k.search).toBeLessThanOrEqual(3);
    expect(k.graphql).toBe(0);
    expect(k.checks).toBe(0);
    // The REST reads of the pull and its reviews: at most two for each PR, and nothing else.
    expect(k.total).toBeLessThanOrEqual(3 + 2 * 60);
  });
  // @req FR:reactor/github-connection/read.light.detail
  it('batches the detail of the kept PRs: 60 PRs take a handful of graphql requests, never one for each PR', async () => {
    const m = metered(60);
    await readFactsLight(new GitHub('t', m.f, 0, new Map(), 0), 'me', ['o'], () => true);
    const k = m.kinds();
    expect(k.graphql).toBeLessThanOrEqual(3);
    expect(k.checks).toBeLessThanOrEqual(60);
  });
  // @req FR:reactor/github-connection/read.light
  it('grows with the PRs by a small constant: 120 PRs cost no more than twice the requests of 60', async () => {
    const a = metered(60);
    await readFactsLight(new GitHub('t', a.f, 0, new Map(), 0), 'me', ['o'], () => true);
    const b = metered(120);
    await readFactsLight(new GitHub('t', b.f, 0, new Map(), 0), 'me', ['o'], () => true);
    expect(b.kinds().total).toBeLessThanOrEqual(a.kinds().total * 2 + 2);
  });
});
