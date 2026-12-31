import { describe, expect, it } from 'vitest';
import { loadPolicy, readQueue, repoList, searchRepos } from '../src/read';
import type { Fetch } from '../src/github';
import { Poller } from '../src/poll';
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

describe('readQueue with pinned PRs', () => {
  const pinnedNode = (n: number, state: string, repo = 'o/hidden') => ({ url: `https://github.com/${repo}/pull/${n}`, number: n, title: `T${n}`, state, repository: { nameWithOwner: repo }, author: { login: 'me' }, headRefOid: 'h', labels: { nodes: [] }, isDraft: false, createdAt: 'c', updatedAt: 'u' });
  const make = (answer: (n: number) => unknown, bodies: string[]) => {
    const f: Fetch = async (url, init) => {
      if (init.body?.includes('p0: repository')) { bodies.push(init.body); return { ok: true, status: 200, json: async () => answer(bodies.length) }; }
      return { ok: true, status: 200, json: async () => (url.endsWith('/user') ? { login: 'me' } : url.includes('/search/issues') ? { total_count: 0, items: [] } : { data: { search: { issueCount: 0, pageInfo: { hasNextPage: false }, nodes: [] } } }) };
    };
    return { fetch: f, env: { GITHUB_TOKEN: 'x' }, now: () => new Date(), readFile: () => '{}', searchGapMs: 0, pinned: () => ['o/hidden#1', 'o/hidden#2', 'o/gone#3'] };
  };
  // @req FR:reactor/github-connection/read.pinned
  // @req FR:reactor/github-connection/read.pinned.state
  it('adds the pinned PRs the repo read did not return in one request, keeps the open ones as rows, and reports the state of each', async () => {
    const bodies: string[] = [];
    const io = make(() => ({ data: { p0: { pullRequest: pinnedNode(1, 'OPEN') }, p1: { pullRequest: pinnedNode(2, 'MERGED') }, p2: { pullRequest: pinnedNode(3, 'CLOSED', 'o/gone') } } }), bodies);
    const r = await readQueue(io, loadPolicy(undefined, io));
    expect(bodies).toHaveLength(1);
    expect(r.list.pinStates).toEqual({ 'o/hidden#1': 'open', 'o/hidden#2': 'merged', 'o/gone#3': 'closed' });
    expect(r.state.facts.map((f) => f.number)).toEqual([1]);
    expect(r.list.rows.map((x) => x.number)).toEqual([1]);
  });
  // @req FR:reactor/queue/groups.pinned.always
  it('gives an open pinned PR of an excluded repo a row that says why it would be hidden', async () => {
    const io = make(() => ({ data: { p0: { pullRequest: pinnedNode(1, 'OPEN') }, p1: { pullRequest: pinnedNode(2, 'MERGED') }, p2: { pullRequest: pinnedNode(3, 'CLOSED', 'o/gone') } } }), []);
    const r = await readQueue(io, { ...loadPolicy(undefined, io), excludeRepos: ['o/hidden'] });
    expect(r.list.rows.map((x) => [x.number, x.detail?.pinnedHidden])).toEqual([[1, 'excluded']]);
  });
  // @req FR:reactor/github-connection/read.pinned.state
  it('reports no state, and does not fail the read, when the request fails', async () => {
    const bodies: string[] = [];
    const io = make(() => ({ errors: [{ message: 'boom' }] }), bodies);
    const r = await readQueue(io, loadPolicy(undefined, io));
    expect(bodies).toHaveLength(1);
    expect(r.list.pinStates).toBeUndefined();
    expect(r.list.rows).toEqual([]);
  });
});

describe('readQueue with a poll state', () => {
  // @req FR:reactor/github-connection/poll.repo
  // @req FR:reactor/github-connection/poll.manual
  it('reads per repo, and a manual refresh reads the summaries again', async () => {
    const seen: string[] = [];
    const f: Fetch = async (url, init) => {
      const kind = init.body?.includes('search(query') ? 'search' : url.includes('/pulls?state=all') ? 'gate' : init.body?.includes('pullRequests(') ? 'summary' : init.body?.includes('nodes(ids') ? 'hydrate' : init.body?.includes('label(name') ? 'label' : init.body?.includes('labels(first') ? 'flags' : url;
      seen.push(kind);
      const json = kind === 'search' ? { data: { search: { issueCount: 1, pageInfo: { hasNextPage: false }, nodes: [{ repository: { nameWithOwner: 'o/a' } }] } } }
        : kind === 'summary' ? { data: { r0: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'N', url: 'https://github.com/o/a/pull/1', number: 1, updatedAt: 'u', headRefOid: 'h' }] } } } }
        : kind === 'hydrate' ? { data: { nodes: [{ url: 'https://github.com/o/a/pull/1', number: 1, title: 't', repository: { nameWithOwner: 'o/a' }, author: { login: 'me' }, headRefOid: 'h' }] } }
        : kind === 'label' || kind === 'flags' ? { data: {} } : url.includes('check-runs') ? { check_runs: [] } : { statuses: [] };
      return { ok: true, status: 200, json: async () => json };
    };
    const io = { fetch: f, env: { GITHUB_TOKEN: 'x' }, now: () => new Date(), readFile: () => '{}', searchGapMs: 0, poll: new Poller() };
    const policy = { ...loadPolicy(undefined, io), user: 'me', owners: ['o'] };
    const r = await readQueue(io, policy);
    expect(r.state.facts.map((x) => x.number)).toEqual([1]);
    expect(seen.filter((s) => s === 'summary')).toHaveLength(1);
    seen.length = 0;
    await readQueue(io, policy);
    // No label answer is kept, so each read asks for both again. @req FR:reactor/github-connection/read.labels.unknown
    expect(seen.sort()).toEqual(['flags', 'label']);
    await readQueue(io, policy, undefined, undefined, { force: true });
    expect(seen.filter((s) => s === 'summary' || s === 'hydrate')).toEqual(['summary']);
  });
});

describe('repoList', () => {
  // @req FR:reactor/queue/policy.repos
  it('lists the known repos with their collection and the excluded flag', () => {
    const io = { readFile: () => JSON.stringify({ 'queue.emoji': 'a/b=x;c/d=z', 'queue.collections': 'P=a', 'queue.exclude-repos': 'c/d, e/f' }) };
    expect(repoList(loadPolicy('f', io))).toEqual([
      { repo: 'a/b', collection: 'P', excluded: false },
      { repo: 'c/d', collection: 'c', excluded: true },
      { repo: 'e/f', collection: 'e', excluded: true },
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

describe('readOnePr', () => {
  const node = (title: string) => ({
    url: 'https://github.com/acme/app/pull/501', number: 501, title, isDraft: false, createdAt: '2026-11-10T12:00:00Z', updatedAt: '2026-11-12T11:00:00Z', body: '', headRefOid: 'abc1234def', mergeable: 'MERGEABLE',
    repository: { nameWithOwner: 'acme/app' }, author: { login: 'owner' }, labels: { nodes: [] }, assignees: { nodes: [] }, reviewRequests: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] }, reviewThreads: { nodes: [] }, files: { nodes: [] },
  });
  const fetchFor = (state: string, title: string, seen: string[]): Fetch => async (url, init) => {
    seen.push(`${init.method} ${url.replace('https://api.github.com', '')}`);
    const json = (x: unknown) => ({ ok: true, status: 200, json: async () => x });
    if (url.endsWith('/repos/acme/app/pulls/501')) return json({ state, node_id: 'N1', html_url: 'https://github.com/acme/app/pull/501', number: 501, title, user: { login: 'owner' }, draft: false, created_at: '2026-11-10T12:00:00Z', updated_at: '2026-11-12T11:00:00Z', body: '', labels: [], assignees: [], head: { sha: 'abc1234def' }, requested_reviewers: [], mergeable: true });
    if (url.endsWith('/pulls/501/reviews?per_page=100')) return json([]);
    if (url.endsWith('/graphql')) return json({ data: { nodes: [node(title)] } });
    if (url.includes('/check-runs')) return json({ check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] });
    if (url.endsWith('/status')) return json({ statuses: [] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const io = (fetch: Fetch) => ({ fetch, env: { GITHUB_TOKEN: 'x' }, now: () => new Date('2026-11-12T12:00:00Z'), readFile: () => '{}' });
  const base = async () => {
    const one = { url: 'https://github.com/acme/app/pull/501', repo: 'acme/app', number: 501, title: 'old', author: 'owner', draft: false, createdAt: '2026-11-10T12:00:00Z', updatedAt: '2026-11-11T11:00:00Z', headOid: 'abc1234def', body: '', labels: [], assignees: [], requested: [], reviews: [], mergeable: 'MERGEABLE', checks: [] };
    const other = { ...one, url: 'https://github.com/acme/app/pull/502', number: 502, title: 'other' };
    const policy = loadPolicy(undefined, io(fetchFor('open', 'x', [])));
    return { facts: [one, other], ctx: { user: 'owner', now: new Date('2026-11-12T12:00:00Z'), agentPrs: new Set<string>(), policy: { ...policy, user: 'owner' } } };
  };
  // @req FR:reactor/actions/refresh.one
  it('swaps the new facts of one PR into the last read and rebuilds the list', async () => {
    const seen: string[] = [];
    const { readOnePr } = await import('../src/read');
    const out = await readOnePr(io(fetchFor('open', 'fresh title', seen)), await base(), 'acme/app', 501);
    expect(out.list.rows.map((r) => r.number).sort()).toEqual([501, 502]);
    expect(out.state.facts.find((f) => f.number === 501)?.title).toBe('fresh title');
    expect(out.state.facts.find((f) => f.number === 502)?.title).toBe('other');
    expect(seen.every((s) => s.startsWith('GET ') || s === 'POST /graphql')).toBe(true);
  });
  // @req FR:reactor/actions/refresh.one.closed
  it('drops a PR that is no longer open', async () => {
    const { readOnePr } = await import('../src/read');
    const out = await readOnePr(io(fetchFor('closed', 'x', [])), await base(), 'acme/app', 501);
    expect(out.list.rows.map((r) => r.number)).toEqual([502]);
  });
});

describe('readQueue Autopilot check', () => {
  const json = (x: unknown) => ({ ok: true, status: 200, json: async () => x });
  const item = { pull_request: {}, node_id: 'N1', html_url: 'https://github.com/acme/app/pull/501', repository_url: 'https://api.github.com/repos/acme/app', number: 501, title: 'feat: x', user: { login: 'owner' }, draft: false, created_at: '2026-11-10T12:00:00Z', updated_at: '2026-11-12T11:00:00Z', labels: [], assignees: [] };
  const fetchFor = (has: boolean, posts: string[]): Fetch => async (url, init) => {
    if (url.endsWith('/user')) return json({ login: 'owner' });
    if (url.includes('/search/issues')) return json(url.includes('author%3Aowner') || url.includes('author:owner') ? { total_count: 1, items: [item] } : { total_count: 0, items: [] });
    if (url.endsWith('/pulls/501')) return json({ head: { sha: 'abc' }, requested_reviewers: [], mergeable: true, draft: false });
    if (url.endsWith('/reviews?per_page=100')) return json([]);
    if (url.endsWith('/graphql')) {
      posts.push(init.body ?? '');
      const q = JSON.parse(init.body ?? '{}').query as string;
      if (q.includes('label(name: $l)')) return json({ data: { r0: { label: has ? { name: 'x' } : null } } });
      if (q.includes('labels(first: 20')) return json({ data: { r0: { live: { nodes: [] }, blocker: { nodes: [{ name: 'Release: Blocker ⛔' }] }, priority: { nodes: [] }, stretch: { nodes: [] } } } });
      return json({ data: { nodes: [] } });
    }
    if (url.includes('/check-runs')) return json({ check_runs: [] });
    if (url.endsWith('/status')) return json({ statuses: [] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const io = (fetch: Fetch) => ({ fetch, env: { GITHUB_TOKEN: 'x' }, now: () => new Date('2026-11-12T12:00:00Z'), readFile: () => '{}', searchGapMs: 0 });
  // @req FR:reactor/github-connection/read.autopilot
  // @req FR:reactor/queue/groups.autopilot.off
  // @req FR:reactor/queue/rows.autopilot
  it('checks the label of the read repos once, and places the owner PR of a repo without it by what it needs', async () => {
    const posts: string[] = [];
    const r = await readQueue(io(fetchFor(false, posts)), { ...loadPolicy(undefined, io(fetchFor(false, []))), user: 'owner' });
    expect(posts.filter((p) => p.includes('label(name: $l)'))).toHaveLength(1);
    expect(r.list.rows[0]).toMatchObject({ number: 501, group: 'waiting-review', autopilotAvailable: false });
    const on = await readQueue(io(fetchFor(true, [])), { ...loadPolicy(undefined, io(fetchFor(true, []))), user: 'owner' });
    expect(on.list.rows[0]).toMatchObject({ autopilotAvailable: true });
    expect(on.list.rows[0]?.group).not.toBe('waiting');
  });
  // @req FR:reactor/github-connection/read.labels
  // @req FR:reactor/queue/rows.labels
  it('reads the flag labels of the read repos once, and offers only the label actions the repo has', async () => {
    const posts: string[] = [];
    const off = await readQueue(io(fetchFor(false, posts)), { ...loadPolicy(undefined, io(fetchFor(false, []))), user: 'owner' });
    expect(posts.filter((p) => p.includes('labels(first: 20'))).toHaveLength(1);
    expect(off.list.rows[0]?.labelActions).toEqual(['blocker']);
    const on = await readQueue(io(fetchFor(true, [])), { ...loadPolicy(undefined, io(fetchFor(true, []))), user: 'owner' });
    expect(on.list.rows[0]?.labelActions).toEqual(['autopilot', 'blocker']);
  });
});
