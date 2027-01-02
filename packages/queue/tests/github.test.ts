import { describe, expect, it } from 'vitest';
import type { ReadStep } from '../src/schema';
import { AutopilotCache, GitHub, LabelCache, RateLimitError, checksOf, factsOf, statusesOf, getToken, queriesFor, readFacts, readFactsLight, type Fetch } from '../src/github';

const node = (n: number, extra: Record<string, unknown> = {}) => ({
  url: `https://github.com/o/r/pull/${n}`, number: n, title: `T${n}`, isDraft: false, createdAt: 'c', updatedAt: 'u', body: '', headRefOid: `sha${n}`, mergeable: 'MERGEABLE',
  repository: { nameWithOwner: 'o/r' }, author: { login: 'me' }, labels: { nodes: [{ name: 'L' }] }, assignees: { nodes: [] },
  reviewRequests: { nodes: [{ requestedReviewer: { login: 'x' } }, { requestedReviewer: {} }] },
  reviews: { nodes: [{ state: 'COMMENTED', body: '🤖 [AI] ok', author: { login: 'me' }, commit: { oid: `sha${n}` } }] },
  comments: { nodes: [] },
  reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ body: 'hi', url: 'u1', author: { login: 'a' } }, { body: 'yo', url: 'u2', author: { login: 'b' } }] } }] },
  files: { nodes: [{ path: 'a', additions: 1, deletions: 2 }] }, ...extra,
});

// A fake fetch that records requests; GraphQL pages 2 PRs at a time over `total` PRs.
function fake(total: number) {
  const calls: { url: string; headers: Record<string, string>; body?: string }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    if (url.endsWith('/graphql')) {
      const after = JSON.parse(init.body!).variables.after as string | null;
      const start = after ? Number(after) : 0;
      const end = Math.min(start + 2, total);
      return { ok: true, status: 200, json: async () => ({ data: { search: { pageInfo: { hasNextPage: end < total, endCursor: String(end) }, nodes: Array.from({ length: end - start }, (_, i) => node(start + i + 1)) } } }) };
    }
    if (url.includes('/check-runs')) return { ok: true, status: 200, json: async () => ({ check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] }) };
    if (url.endsWith('/status')) return { ok: true, status: 200, json: async () => ({ statuses: [{ context: 'legacy', state: 'failure' }] }) };
    if (url.endsWith('/user')) return { ok: true, status: 200, json: async () => ({ login: 'me' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { f, calls };
}

describe('token', () => {
  // @req FR:reactor/github-connection/auth.token
  it('prefers GITHUB_TOKEN', async () => expect(await getToken({ GITHUB_TOKEN: ' t1 ' }, async () => 'gh')).toBe('t1'));
  it('falls back to gh auth token', async () => {
    const seen: string[][] = [];
    expect(await getToken({}, async (a) => { seen.push(a); return 'gh-token\n'; })).toBe('gh-token');
    expect(seen).toEqual([['auth', 'token']]);
  });
  // @req FR:reactor/github-connection/auth.token.missing
  it('fails when gh gives nothing', async () => { await expect(getToken({}, async () => '')).rejects.toThrow(/GITHUB_TOKEN/); });
});

describe('GitHub', () => {
  // @req FR:reactor/github-connection/read.retry
  it('retries a 502 up to twice, then fails', async () => {
    let n = 0;
    const flaky: Fetch = async () => (++n < 3 ? { ok: false, status: 502, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ login: 'me' }) });
    expect(await new GitHub('t', flaky, 0).login()).toBe('me');
    n = -10;
    await expect(new GitHub('t', flaky, 0).login()).rejects.toThrow('GitHub request failed (502).');
  });
  // @req FR:reactor/github-connection/read.page
  it('pages the search past 50 PRs', async () => {
    const { f } = fake(120);
    expect(await new GitHub('tok', f).search('q')).toHaveLength(120);
  });
  it('sends the token only in the Authorization header', async () => {
    const { f, calls } = fake(3);
    await new GitHub('SECRET', f).search('q');
    for (const c of calls) { expect(c.headers.Authorization).toBe('Bearer SECRET'); expect(c.url + (c.body ?? '')).not.toContain('SECRET'); }
  });
  // @req FR:reactor/github-connection/auth.token.private
  // @req FR:reactor/github-connection/auth.token.private.output
  it('never puts the token in an error', async () => {
    const f: Fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
    await expect(new GitHub('SECRET', f).login()).rejects.toThrow('GitHub request failed (401).');
    await expect(new GitHub('SECRET', f).login()).rejects.not.toThrow(/SECRET/);
  });
  it('reports a GraphQL error without echoing the request', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ message: 'timeout' }] }) });
    await expect(new GitHub('t', f).search('q')).rejects.toThrow('GitHub search failed: timeout');
  });
});

describe('label caches', () => {
  // @req FR:reactor/github-connection/read.labels.limit
  it('passes a rate limit up to the read, and still treats any other failure as no answer', async () => {
    const limit = new RateLimitError(new Date(Date.now() + 60_000), { kind: 'primary' });
    await expect(new LabelCache().flags({ flagLabels: async () => { throw limit; } }, ['a/b'])).rejects.toBe(limit);
    await expect(new AutopilotCache().missing({ hasLabel: async () => { throw limit; } }, ['a/b'], 'L')).rejects.toBe(limit);
    expect((await new LabelCache().flags({ flagLabels: async () => { throw new Error('boom'); } }, ['a/b'])).size).toBe(0);
  });
});

describe('search pacing', () => {
  // @req FR:reactor/github-connection/read.page.pace
  it('queues parallel searches one gap apart instead of letting them burst', async () => {
    const times: number[] = [];
    const f: Fetch = async () => { times.push(Date.now()); return { ok: true, status: 200, json: async () => ({ total_count: 0, items: [] }) }; };
    const gh = new GitHub('t', f, 0, new Map(), 80);
    await Promise.all([gh.searchLight('a'), gh.searchLight('b'), gh.searchLight('c')]);
    times.sort((a, b) => a - b);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(60);
    expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(60);
  });
});

describe('facts', () => {
  // @req FR:reactor/github-connection/read.bot-login
  it('gives a bot login the [bot] suffix that GraphQL leaves off, and carries the fork flag', () => {
    const f = factsOf(node(7, { author: { __typename: 'Bot', login: 'dependabot' }, isCrossRepository: true, comments: { nodes: [{ body: 'x', author: { __typename: 'Bot', login: 'renovate[bot]' } }] }, reviews: { nodes: [{ state: 'COMMENTED', author: { __typename: 'Bot', login: 'copilot-pull-request-reviewer' } }] } }));
    expect(f.author).toBe('dependabot[bot]');
    expect(f.fork).toBe(true);
    expect(f.comments?.[0]?.author).toBe('renovate[bot]');
    expect(f.reviews[0]?.author).toBe('copilot-pull-request-reviewer[bot]');
    expect(factsOf(node(8, { author: { __typename: 'User', login: 'dependabot' } })).author).toBe('dependabot');
    expect(factsOf(node(9)).fork).toBeUndefined();
  });
  // @req FR:reactor/github-connection/read.output
  // @req FR:reactor/github-connection/read.sources
  it('maps a PR node to facts', () => {
    const f = factsOf(node(7));
    expect(f).toMatchObject({ repo: 'o/r', number: 7, author: 'me', labels: ['L'], requested: ['x'], headOid: 'sha7', files: [{ path: 'a', additions: 1, deletions: 2 }] });
    expect(f.reviews[0]).toEqual({ author: 'me', state: 'COMMENTED', body: '🤖 [AI] ok', commitOid: 'sha7' });
    expect(f.threads?.[0]).toMatchObject({ resolved: false, lastAuthor: 'b', lastBody: 'yo', url: 'u2' });
  });
  // @req FR:reactor/github-connection/read.marker
  it('carries the id of a review thread and puts its first comment before the last ones, so the thread names who started it', () => {
    const c = (login: string, url: string) => ({ body: login, url, author: { login } });
    const f = factsOf(node(9, { reviewThreads: { nodes: [{ id: 'T1', isResolved: false, head: { nodes: [c('starter', 'u0')] }, comments: { nodes: [c('b', 'u3'), c('c', 'u4'), c('d', 'u5')] } }] } }));
    expect(f.threads?.[0]?.nodeId).toBe('T1');
    expect(f.threads?.[0]?.comments?.map((x) => x.author)).toEqual(['starter', 'b', 'c', 'd']);
  });
  // @req FR:reactor/queue/rows.fields.draftreview
  it('sets a pending review only from a PENDING review: not a draft PR, and not a submitted review', () => {
    expect(factsOf(node(9, { isDraft: true })).pendingReview).toBeUndefined();
    const submitted = factsOf(node(9, { reviews: { nodes: [{ state: 'COMMENTED', body: 'x', author: { login: 'other' } }, { state: 'APPROVED', body: '', author: { login: 'me' } }] } }));
    expect(submitted.pendingReview).toBeUndefined();
  });
  it('maps a pending review and the head commit time', () => {
    const f = factsOf(node(8, { commits: { nodes: [{ commit: { committedDate: '2026-11-11T00:00:00Z' } }] }, reviews: { nodes: [{ state: 'PENDING', body: 'draft', url: 'pu', author: { login: 'me' }, comments: { nodes: [{ path: 'a.ts', body: 'nit' }] } }, { state: 'COMMENTED', body: 'x', author: { login: 'me' }, commit: { oid: 's' } }] } }));
    expect(f.headAt).toBe('2026-11-11T00:00:00Z');
    expect(f.pendingReview).toEqual({ url: 'pu', body: 'draft', comments: [{ path: 'a.ts', body: 'nit' }] });
    expect(f.reviews).toHaveLength(1);
  });
  // @req FR:reactor/queue/rows.stalled
  it('skips a cancelled, stale, or failing advisory run: PR 409 shows a cancelled copilot-pull-request-reviewer', () => {
    const run = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });
    expect(checksOf([run('copilot-pull-request-reviewer', 'cancelled'), run('old', 'stale'), run('Lint (advisory)', 'failure'), run('Test', 'failure'), run('Verify', 'success')]).map((c) => c.state)).toEqual(['skip', 'skip', 'skip', 'fail', 'pass']);
    expect(statusesOf([{ context: 'lint (advisory)', state: 'failure' }, { context: 'ci', state: 'failure' }]).map((c) => c.state)).toEqual(['skip', 'fail']);
  });
  /**
   * @req FR:reactor/github-connection/read.ci.link
   * @req FR:reactor/github-connection/read.review
   */
  it('keeps the link of each run and status, and the review decision', () => {
    expect(checksOf([{ name: 'Test', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/o/r/runs/1', details_url: 'https://ci/x' }])[0]).toMatchObject({ name: 'Test', state: 'fail', url: 'https://github.com/o/r/runs/1' });
    expect(checksOf([{ name: 'Ext', status: 'completed', conclusion: 'failure', details_url: 'https://ci/x' }])[0]!.url).toBe('https://ci/x');
    expect(statusesOf([{ context: 'ci', state: 'failure', target_url: 'https://ci/y' }])[0]).toMatchObject({ name: 'ci', url: 'https://ci/y' });
    expect(factsOf(node(9, { reviewDecision: 'REVIEW_REQUIRED' })).reviewDecision).toBe('REVIEW_REQUIRED');
    expect(factsOf(node(9)).reviewDecision).toBeUndefined();
  });
  it('maps check runs', () => {
    expect(checksOf([
      { name: 'a', status: 'completed', conclusion: 'success' }, { name: 'b', status: 'in_progress', conclusion: null },
      { name: 'c', status: 'completed', conclusion: 'failure' }, { name: 'd', status: 'completed', conclusion: 'skipped' },
      { name: 'e', status: 'completed', conclusion: 'action_required' },
    ]).map((c) => c.state)).toEqual(['pass', 'pending', 'fail', 'skip', 'action']);
  });
});

describe('readFacts', () => {
  // @req FR:reactor/github-connection/read.ci
  it('reads CI apart from the search and dedups PRs across queries', async () => {
    const { f, calls } = fake(3);
    const facts = await readFacts(new GitHub('t', f), 'me', ['o1', 'o2']);
    expect(facts).toHaveLength(3);
    expect(facts.every((x) => x.checks[0]?.state === 'pass' && x.checks[1]?.state === 'fail')).toBe(true);
    expect(calls.some((c) => c.url.includes('/check-runs'))).toBe(true);
    expect(calls.filter((c) => c.url.endsWith('/graphql') && /files\(first/.test(c.body!)).length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.url.includes('/check-runs'))).toHaveLength(3);
  });
  it('counts a failed CI read as running, not passing', async () => {
    const base = fake(1).f;
    const f: Fetch = async (url, init) => (url.includes('/commits/') ? { ok: false, status: 500, json: async () => ({}) } : base(url, init));
    const facts = await readFacts(new GitHub('t', f), 'me', []);
    expect(facts[0]?.checks).toEqual([{ name: 'CI read failed', state: 'pending' }]);
  });
  // @req FR:reactor/github-connection/read.ci.batch
  it('reads the CI of 45 PRs in 3 requests, maps runs and statuses, and leaves out a PR with more than 100 checks or no answer', async () => {
    const bodies: string[] = [];
    const learned: [string, string, number][] = [];
    const f: Fetch = async (_url, init) => {
      bodies.push(init.body!);
      const asked = [...(JSON.parse(init.body!) as { query: string }).query.matchAll(/(p\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)];
      const data = Object.fromEntries(asked.map(([, alias, , , n]) => {
        const num = Number(n);
        if (num === 3) return [alias, { pullRequest: null }];
        const nodes = [
          { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:02:00Z', permalink: 'https://x/run/1', detailsUrl: 'https://x/d/1' },
          { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: null, startedAt: '2026-12-01T00:00:00Z', completedAt: null },
          { __typename: 'CheckRun', name: 'old', status: 'COMPLETED', conclusion: 'CANCELLED', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:00:30Z' },
          { __typename: 'StatusContext', context: 'ci/legacy', state: 'FAILURE', targetUrl: 'https://x/s' },
        ];
        return [alias, { pullRequest: { commits: { nodes: [{ commit: { oid: 'h', statusCheckRollup: { contexts: { pageInfo: { hasNextPage: num === 4 }, nodes } } } }] } } }];
      }));
      return { ok: true, status: 200, json: async () => ({ data }) };
    };
    const gh = new GitHub('t', f);
    gh.observe = (repo, name, ms) => learned.push([repo, name, ms]);
    const got = await gh.checksBatch(Array.from({ length: 45 }, (_, i) => ({ repo: 'o/r', number: i + 1 })));
    expect(bodies).toHaveLength(3);
    expect(got.has('o/r#3')).toBe(false);
    expect(got.has('o/r#4')).toBe(false);
    expect(got.size).toBe(43);
    expect(got.get('o/r#1')).toEqual([
      { name: 'build', state: 'pass', startedAt: '2026-12-01T00:00:00Z', url: 'https://x/run/1' },
      { name: 'lint', state: 'pending', startedAt: '2026-12-01T00:00:00Z' },
      { name: 'old', state: 'skip', startedAt: '2026-12-01T00:00:00Z' },
      { name: 'ci/legacy', state: 'fail', url: 'https://x/s' },
    ]);
    expect(learned).toContainEqual(['o/r', 'build', 120_000]);
    // A name that is not a repo is never put in a query.
    expect((await gh.checksBatch([{ repo: 'o/r"x', number: 1 }])).size).toBe(0);
  });
  // @req FR:reactor/github-connection/read.pinned
  // @req FR:reactor/github-connection/read.pinned.state
  it('reads many pinned PRs in one request with an aliased node each, and answers the state, the facts and the CI of each open one', async () => {
    const bodies: string[] = [];
    const run = { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:02:00Z' };
    const f: Fetch = async (_url, init) => {
      bodies.push(init.body!);
      const head = { nodes: [{ commit: { oid: 'sha2', statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [run] } } } }] };
      const data = { p0: { pullRequest: { ...node(1), state: 'MERGED' } }, p1: { pullRequest: { ...node(2), state: 'OPEN', head } }, p2: { pullRequest: { ...node(3), state: 'CLOSED' } }, p3: { pullRequest: null } };
      return { ok: true, status: 200, json: async () => ({ data }) };
    };
    const got = await new GitHub('t', f).pinned(['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4', 'bad"repo#5']);
    expect(bodies).toHaveLength(1);
    expect((JSON.parse(bodies[0]!) as { query: string }).query).toContain('p3: repository(owner: "o", name: "r") { pullRequest(number: 4)');
    expect(bodies[0]).not.toContain('bad');
    expect([...got].map(([k, v]) => [k, v.state])).toEqual([['o/r#1', 'merged'], ['o/r#2', 'open'], ['o/r#3', 'closed']]);
    expect(got.get('o/r#1')!.facts).toBeUndefined();
    expect(got.get('o/r#2')!.facts).toMatchObject({ number: 2, title: 'T2', checks: [{ name: 'build', state: 'pass' }] });
  });
  // @req FR:reactor/github-connection/poll.mass
  it('searches the open PRs of many repos in groups of at most 240 characters, and lists a repo with none as empty', async () => {
    const queries: string[] = [];
    const f: Fetch = async (_url, init) => {
      const b = JSON.parse(init.body!) as { query: string; variables: { q: string } };
      queries.push(b.variables.q);
      const names = [...b.variables.q.matchAll(/repo:(\S+)/g)].map((m) => m[1]!);
      const nodes = names.filter((n) => !n.endsWith('/empty')).map((n, i) => ({ url: `https://github.com/${n}/pull/${i + 1}`, number: i + 1, repository: { nameWithOwner: n } }));
      return { ok: true, status: 200, json: async () => ({ data: { search: { issueCount: nodes.length, pageInfo: { hasNextPage: false }, nodes } } }) };
    };
    const repos = [...Array.from({ length: 30 }, (_, i) => `owner${i}/repository-name${i}`), 'o/empty'];
    const out = await new GitHub('t', f, 0, new Map(), 0).searchSummaries(repos);
    expect(queries.length).toBeGreaterThan(1);
    expect(queries.every((q) => q.length <= 240 + 'is:pr is:open '.length)).toBe(true);
    expect(out.size).toBe(31);
    expect(out.get('o/empty')).toEqual([]);
    expect(out.get('owner3/repository-name3')).toHaveLength(1);
  });
  // @req FR:reactor/github-connection/poll.mass
  it('reads a group of repos that matches more than 1000 PRs one repo at a time', async () => {
    const bodies: string[] = [];
    const f: Fetch = async (_url, init) => {
      const b = JSON.parse(init.body!) as { query: string };
      bodies.push(b.query);
      if (b.query.includes('search(')) return { ok: true, status: 200, json: async () => ({ data: { search: { issueCount: 1500, pageInfo: { hasNextPage: true }, nodes: [] } } }) };
      return { ok: true, status: 200, json: async () => ({ data: { r0: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [{ url: 'https://github.com/o/a/pull/1', number: 1 }] } }, r1: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } } }) };
    };
    const out = await new GitHub('t', f, 0, new Map(), 0).searchSummaries(['o/a', 'o/b']);
    expect(bodies.filter((q) => q.includes('search(')).length).toBe(1);
    expect(out.get('o/a')).toHaveLength(1);
    expect(out.get('o/b')).toEqual([]);
  });
  it('reads every page of check runs', async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `c${i}`, status: 'completed', conclusion: 'success' }));
    const urls: string[] = [];
    const f: Fetch = async (url) => { urls.push(url); const p = Number(/[&?]page=(\d+)/.exec(url)?.[1] ?? 0); return { ok: true, status: 200, json: async () => (url.endsWith('/status') ? {} : { check_runs: page(p === 1 ? 100 : 3) }) }; };
    expect(await new GitHub('t', f).checks('o/r', 'sha')).toHaveLength(103);
    expect(urls.filter((u) => u.includes('check-runs'))).toHaveLength(2);
  });
  it('builds one query for authored, one for requested, and one per owner', () => {
    expect(queriesFor('me', ['a', 'b'])).toHaveLength(4);
    expect(queriesFor('me', [])[2]).toContain('user:me');
  });
  // @req FR:reactor/github-connection/read.light.scope.repo
  it('searches an owner/repo entry with repo: and an owner with user:', () => {
    const qs = queriesFor('me', ['a', 'b/c']);
    expect(qs[0]).toContain(' user:a repo:b/c');
    expect(qs[3]).toContain('repo:b/c');
    expect(qs[3]).not.toContain('user:b/c');
    expect(qs[2]).toContain('user:a');
  });
});

const hdr = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

describe('rate limit', () => {
  /**
   * @req FR:reactor/github-connection/limit.stop
   * @req FR:reactor/github-connection/limit.stop.retry
   * @req FR:reactor/github-connection/limit.stop.reset
   */
  it('stops on 403 with no quota left, reports the reset time, and never retries', async () => {
    let n = 0;
    const reset = Math.floor(Date.now() / 1000) + 600;
    const f: Fetch = async () => { n++; return { ok: false, status: 403, headers: hdr({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), json: async () => ({}) }; };
    const err = await new GitHub('t', f, 0).login().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).resetAt.getTime()).toBe(reset * 1000);
    expect(err.message).toMatch(/^GitHub rate limit reached. Retry at \d\d:\d\d\.$/);
    expect(n).toBe(1);
  });
  // @req FR:reactor/github-connection/limit.signal
  // @req FR:reactor/github-connection/limit.stop.reset
  it('reads Retry-After on 429', async () => {
    const f: Fetch = async () => ({ ok: false, status: 429, headers: hdr({ 'retry-after': '120' }), json: async () => ({}) });
    const err = (await new GitHub('t', f, 0).login().catch((e) => e)) as RateLimitError;
    expect(err.resetAt.getTime() - Date.now()).toBeGreaterThan(100_000);
  });
  // @req FR:reactor/github-connection/limit.which
  it('says which limit hit: the quota of a resource, or a burst limit by Retry-After or by its text', async () => {
    const reset = Math.floor(Date.now() / 1000) + 30;
    const primary = (await new GitHub('t', async () => ({ ok: false, status: 403, headers: hdr({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset), 'x-ratelimit-resource': 'search' }), json: async () => ({}) }), 0).login().catch((e) => e)) as RateLimitError;
    expect(primary.info).toEqual({ kind: 'primary', resource: 'search', remaining: 0 });
    const retry = (await new GitHub('t', async () => ({ ok: false, status: 403, headers: hdr({ 'retry-after': '60', 'x-ratelimit-remaining': '4000', 'x-ratelimit-resource': 'core' }), json: async () => ({}) }), 0).login().catch((e) => e)) as RateLimitError;
    expect(retry.info).toEqual({ kind: 'secondary', resource: 'core', remaining: 4000 });
    const text = (await new GitHub('t', async () => ({ ok: false, status: 403, headers: hdr({}), json: async () => ({ message: 'You have exceeded a secondary rate limit.' }) }), 0).login().catch((e) => e)) as RateLimitError;
    expect(text.info).toEqual({ kind: 'secondary' });
  });
  // @req FR:reactor/github-connection/poll.discover.graphql
  it('finds the repos with open PRs by GraphQL search, never by REST search, and pages past 100', async () => {
    const urls: string[] = [];
    const f: Fetch = async (url, init) => {
      urls.push(url);
      const after = (JSON.parse(init.body!) as { variables: { after: string | null } }).variables.after;
      const nodes = after ? [{ repository: { nameWithOwner: 'o/b' } }, { repository: { nameWithOwner: 'O/A' } }] : [{ repository: { nameWithOwner: 'o/a' } }];
      return { ok: true, status: 200, json: async () => ({ data: { search: { issueCount: 3, pageInfo: { hasNextPage: !after, endCursor: 'c1' }, nodes } } }) };
    };
    expect(await new GitHub('t', f, 0, new Map(), 0).searchRepoNames('is:pr is:open user:o')).toEqual(['o/a', 'o/b']);
    expect(urls).toEqual(['https://api.github.com/graphql', 'https://api.github.com/graphql']);
    const big: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { search: { issueCount: 1500, pageInfo: { hasNextPage: true }, nodes: [] } } }) });
    await expect(new GitHub('t', big, 0, new Map(), 0).searchRepoNames('q')).rejects.toThrow(/More than 1000 open PRs/);
  });
  // @req FR:reactor/github-connection/limit.signal
  it('treats a GraphQL rate limit error as a rate limit', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }) });
    await expect(new GitHub('t', f).search('q')).rejects.toBeInstanceOf(RateLimitError);
  });
  // @req FR:reactor/github-connection/limit.stop.reset
  it('reads the reset time from the headers of a GraphQL rate limit', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, headers: hdr({ 'retry-after': '120' }), json: async () => ({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }) });
    const err = (await new GitHub('t', f).search('q').catch((e) => e)) as RateLimitError;
    expect(err.resetAt.getTime() - Date.now()).toBeGreaterThan(100_000);
  });
  it('does not call a plain 403 a rate limit', async () => {
    const f: Fetch = async () => ({ ok: false, status: 403, headers: hdr({ 'x-ratelimit-remaining': '10' }), json: async () => ({}) });
    await expect(new GitHub('t', f).login()).rejects.toThrow('GitHub request failed (403).');
  });
});

describe('readFactsLight', () => {
  const item = (n: number) => ({ node_id: `N${n}`, html_url: `https://github.com/o/r/pull/${n}`, repository_url: 'https://api.github.com/repos/o/r', number: n, title: `T${n}`, user: { login: 'me' }, created_at: 'c', updated_at: 'u', body: '', labels: [], assignees: [], pull_request: {} });
  function fakeRest(total: number) {
    const urls: string[] = [];
    const f: Fetch = async (url, init) => {
      urls.push(url);
      const json = async (): Promise<unknown> => {
        if (url.includes('/search/issues')) return { total_count: total, items: Array.from({ length: total }, (_, i) => item(i + 1)) };
        const m = /pulls\/(\d+)(\/reviews)?/.exec(url);
        if (m && m[2]) return [];
        if (m) return { draft: false, head: { sha: `sha${m[1]}` }, requested_reviewers: [], mergeable: true };
        if (url.endsWith('/graphql')) return { data: { nodes: (JSON.parse(init.body!).variables.ids as string[]).map((id) => node(Number(id.slice(1)))) } };
        if (url.includes('check-runs')) return { check_runs: [] };
        if (url.endsWith('/status')) return { statuses: [] };
        return {};
      };
      return { ok: true, status: 200, json };
    };
    return { f, urls };
  }
  // @req FR:reactor/github-connection/read.light
  // @req FR:reactor/github-connection/read.light.detail
  it('reads with REST, then hydrates and reads CI only for kept PRs', async () => {
    const { f, urls } = fakeRest(4);
    const facts = await readFactsLight(new GitHub('t', f), 'me', ['o'], (x) => x.number % 2 === 0);
    expect(facts).toHaveLength(4);
    expect(facts.find((x) => x.number === 2)?.threads).toBeDefined();
    expect(facts.find((x) => x.number === 1)?.threads).toBeUndefined();
    expect(facts.find((x) => x.number === 2)?.headOid).toBe('sha2');
    expect(urls.filter((u) => u.includes('/check-runs'))).toHaveLength(2);
    expect(urls.filter((u) => u.endsWith('/graphql'))).toHaveLength(1);
  });
  // @req FR:reactor/github-connection/step.report
  // @req FR:reactor/github-connection/step.report.order
  it('reports each step in order: one list per owner, one read per PR, then the details', async () => {
    const { f } = fakeRest(3);
    const steps: ReadStep[] = [];
    await readFactsLight(new GitHub('t', f), 'me', ['o'], (x) => x.number === 1, (s) => steps.push(s));
    expect(steps).toEqual([
      { step: 'list', owner: 'me', n: 1, of: 3 }, { step: 'list', owner: 'me', n: 2, of: 3 }, { step: 'list', owner: 'o', n: 3, of: 3 },
      ...[1, 2, 3].map((n) => ({ step: 'read', n, of: 3 })),
      { step: 'detail', of: 1 },
    ]);
  });
  // @req FR:reactor/github-connection/step.report.none
  it('reads the same with no callback', async () => {
    const { f } = fakeRest(2);
    expect(await readFactsLight(new GitHub('t', f), 'me', [], () => false)).toHaveLength(2);
  });
  // @req FR:reactor/github-connection/read.page.serial
  it('sends one search request at a time', async () => {
    const { f } = fakeRest(1);
    const live: string[] = [];
    let peak = 0;
    const slow: Fetch = async (u, i) => {
      const search = u.includes('/search/issues');
      if (search) { live.push(u); peak = Math.max(peak, live.length); await new Promise((r) => setTimeout(r, 5)); live.pop(); }
      return f(u, i);
    };
    await readFactsLight(new GitHub('t', slow), 'me', [], () => false);
    expect(peak).toBe(1);
  });
  // @req FR:reactor/github-connection/read.page.serial
  it('reads the pages of one search in order', async () => {
    const seen: number[] = [];
    const f: Fetch = async (u) => {
      const page = Number(/[?&]page=(\d+)/.exec(u)![1]);
      seen.push(page);
      await new Promise((r) => setTimeout(r, 10 - page));
      return { ok: true, status: 200, json: async () => ({ total_count: 250, items: [] }) };
    };
    await new GitHub('t', f).searchLight('q');
    expect(seen).toEqual([1, 2, 3]);
  });
  // @req FR:reactor/github-connection/read.light.degrade
  it('hides a PR whose head read fails and still loads the queue', async () => {
    const { f } = fakeRest(3);
    const bad: Fetch = async (u, i) => (u.endsWith('/pulls/2') ? { ok: false, status: 500, headers: hdr({}), json: async () => ({}) } : f(u, i));
    const facts = await readFactsLight(new GitHub('t', bad, 0), 'me', [], (x) => x.headOid !== '');
    expect(facts).toHaveLength(3);
    expect(facts.find((x) => x.number === 2)?.headOid).toBe('');
    expect(facts.find((x) => x.number === 1)?.headOid).toBe('sha1');
    expect(facts.find((x) => x.number === 2)?.unread).toBe(true);
    expect(facts.find((x) => x.number === 1)?.unread).toBeUndefined();
  });
  // @req FR:reactor/github-connection/read.light.degrade
  it('stops the read when a head read is rate limited', async () => {
    const { f } = fakeRest(3);
    const limited: Fetch = async (u, i) => (u.endsWith('/pulls/2') ? { ok: false, status: 429, headers: hdr({ 'retry-after': '60' }), json: async () => ({}) } : f(u, i));
    await expect(readFactsLight(new GitHub('t', limited), 'me', [], () => true)).rejects.toBeInstanceOf(RateLimitError);
  });
  /**
   * @req FR:reactor/github-connection/read.cond
   * @req FR:reactor/github-connection/read.cond.reuse
   * @req FR:reactor/github-connection/read.cond.store
   */
  it('asks again with the stored ETag and reuses the answer on 304', async () => {
    const sent: (string | undefined)[] = [];
    const f: Fetch = async (_u, i) => {
      sent.push(i.headers['If-None-Match']);
      return i.headers['If-None-Match'] === '"v1"'
        ? { ok: false, status: 304, headers: hdr({}), json: async () => { throw new Error('no body'); } }
        : { ok: true, status: 200, headers: hdr({ etag: '"v1"' }), json: async () => ({ login: 'me' }) };
    };
    const etags = new Map();
    expect(await new GitHub('t', f, 0, etags).login()).toBe('me');
    expect(await new GitHub('t', f, 0, etags).login()).toBe('me');
    expect(sent).toEqual([undefined, '"v1"']);
  });
  // @req FR:reactor/github-connection/read.cond.account
  it('never sends one sign-in\'s ETag with another sign-in\'s read', async () => {
    const sent: (string | undefined)[] = [];
    const f: Fetch = async (_u, i) => { sent.push(i.headers['If-None-Match']); return { ok: true, status: 200, headers: hdr({ etag: '"v1"' }), json: async () => ({ login: 'me' }) }; };
    const etags = new Map();
    await new GitHub('token-a', f, 0, etags).login();
    await new GitHub('token-b', f, 0, etags).login();
    await new GitHub('token-a', f, 0, etags).login();
    expect(sent).toEqual([undefined, undefined, '"v1"']);
  });
  // @req FR:reactor/github-connection/read.cond.count
  it('counts its requests and those answered 304', async () => {
    const f: Fetch = async (_u, i) => (i.headers['If-None-Match'] ? { ok: false, status: 304, headers: hdr({}), json: async () => ({}) } : { ok: true, status: 200, headers: hdr({ etag: '"v1"' }), json: async () => ({ login: 'me' }) });
    const etags = new Map();
    const stats = { requests: 0, notModified: 0 };
    await new GitHub('t', f, 0, etags, 0, stats).login();
    await new GitHub('t', f, 0, etags, 0, stats).login();
    expect(stats).toEqual({ requests: 2, notModified: 1 });
  });
  // @req FR:reactor/github-connection/read.time
  it('times its requests, its retries, and its waits, and names the slowest', async () => {
    let n = 0;
    const f: Fetch = async () => { n++; await new Promise((r) => setTimeout(r, 15)); return n === 1 ? { ok: false, status: 503, headers: hdr({}), json: async () => ({}) } : { ok: true, status: 200, headers: hdr({}), json: async () => ({ login: 'me', total_count: 0, items: [] }) }; };
    const stats: Record<string, unknown> = { requests: 0, notModified: 0, requestMs: 0, paceMs: 0, retries: 0, slowMs: 0 };
    const gh = new GitHub('t', f, 0, new Map(), 40, stats as never);
    await gh.login();
    await gh.searchLight('is:pr');
    await gh.searchLight('is:pr');
    expect(stats.retries).toBe(1);
    expect(stats.requestMs as number).toBeGreaterThanOrEqual(60);
    expect(stats.paceMs as number).toBeGreaterThanOrEqual(10);
    expect(stats.slowMs as number).toBeGreaterThanOrEqual(15);
    expect(stats.slow).toBe('/user');
  });
  // @req FR:reactor/github-connection/read.cond
  it('sends no ETag for a read it never made and none for GraphQL', async () => {
    const seen: Record<string, string>[] = [];
    const f: Fetch = async (_u, i) => { seen.push(i.headers); return { ok: true, status: 200, headers: hdr({ etag: '"g"' }), json: async () => ({ data: { search: { pageInfo: { hasNextPage: false }, nodes: [] } } }) }; };
    const etags = new Map();
    await new GitHub('t', f, 0, etags).search('q');
    await new GitHub('t', f, 0, etags).search('q');
    expect(seen.every((h) => !('If-None-Match' in h))).toBe(true);
    expect(etags.size).toBe(0);
  });
  // @req FR:reactor/github-connection/read.cond.store
  it('drops the oldest answers when the store is full', async () => {
    const f: Fetch = async (u) => ({ ok: true, status: 200, headers: hdr({ etag: '"e"' }), json: async () => ({ u }) });
    const etags = new Map();
    const gh = new GitHub('t', f, 0, etags);
    for (let i = 0; i < 5002; i++) await (gh as unknown as { call(u: string): Promise<unknown> }).call(`https://api.github.com/x/${i}`);
    expect(etags.size).toBe(5000);
    expect([...etags.keys()].some((k) => k.endsWith(' https://api.github.com/x/0'))).toBe(false);
  });
  // @req FR:reactor/github-connection/read.cond
  it('still reports a rate limit on a conditional read', async () => {
    let n = 0;
    const f: Fetch = async () => (n++ === 0
      ? { ok: true, status: 200, headers: hdr({ etag: '"v1"' }), json: async () => ({ login: 'me' }) }
      : { ok: false, status: 429, headers: hdr({ 'retry-after': '60' }), json: async () => ({}) });
    const etags = new Map();
    await new GitHub('t', f, 0, etags).login();
    await expect(new GitHub('t', f, 0, etags).login()).rejects.toBeInstanceOf(RateLimitError);
  });
  // @req FR:reactor/github-connection/read.light.scope
  it('scopes the authored and review-requested searches to the owners', () => {
    const qs = queriesFor('me', ['o1', 'o2']);
    expect(qs[0]).toContain('user:o1 user:o2');
    expect(qs[1]).toContain('user:o1 user:o2');
  });
  it('lists every owner whole, with no focus repo', () => {
    const qs = queriesFor('me', ['a', 'b/c']);
    expect(qs.some((q) => q.endsWith('repo:b/c archived:false') && q.startsWith('is:pr is:open repo:b/c'))).toBe(true);
    expect(qs.some((q) => q.includes('reviewed-by:') || q.includes('milestone:'))).toBe(false);
  });
  // @req FR:reactor/github-connection/limit.stop
  it('stops the read when hydration is rate limited, so no degraded list is cached', async () => {
    const { f } = fakeRest(2);
    const limited: Fetch = async (u, i) => (u.endsWith('/graphql') ? { ok: false, status: 429, headers: hdr({ 'retry-after': '60' }), json: async () => ({}) } : f(u, i));
    await expect(readFactsLight(new GitHub('t', limited), 'me', [], () => true)).rejects.toBeInstanceOf(RateLimitError);
  });
  // @req FR:reactor/github-connection/limit.signal
  it('treats a 403 that names a secondary rate limit as a rate limit', async () => {
    const f: Fetch = async () => ({ ok: false, status: 403, headers: hdr({}), json: async () => ({ message: 'You have exceeded a secondary rate limit.' }) });
    await expect(new GitHub('t', f).login()).rejects.toBeInstanceOf(RateLimitError);
  });
  // @req FR:reactor/github-connection/limit.stop.reset
  it('reads Retry-After as an HTTP date and never reports a time before now', async () => {
    const at = new Date(Date.now() + 120_000).toUTCString();
    const f: Fetch = async () => ({ ok: false, status: 429, headers: hdr({ 'retry-after': at }), json: async () => ({}) });
    const e = await new GitHub('t', f).login().catch((x) => x);
    expect(e.resetAt.getTime()).toBeGreaterThan(Date.now() + 60_000);
    const past: Fetch = async () => ({ ok: false, status: 429, headers: hdr({ 'x-ratelimit-reset': '1' }), json: async () => ({}) });
    expect((await new GitHub('t', past).login().catch((x) => x)).resetAt.getTime()).toBeGreaterThanOrEqual(Date.now() - 50);
  });
  // @req FR:reactor/github-connection/read.retry
  it('retries a 503 and gives up after two retries', async () => {
    let n = 0;
    const f: Fetch = async () => { n++; return { ok: false, status: 503, headers: hdr({}), json: async () => ({}) }; };
    await expect(new GitHub('t', f, 1).login()).rejects.toThrow('503');
    expect(n).toBe(3);
  });
});

describe('long lists', () => {
  const info = (more: boolean, cursor: string) => ({ hasNextPage: more, hasPreviousPage: more, startCursor: cursor, endCursor: cursor });
  // A PR whose reviews and files run past their first window, served by a fake that pages by cursor.
  const long = () => {
    const bodies: string[] = [];
    const f: Fetch = async (_u, init) => {
      const q = JSON.parse(init.body!).query as string;
      bodies.push(q);
      const json = q.includes('node(id:')
        ? { data: { node: q.includes('reviews(') ? { reviews: { pageInfo: info(false, 'c0'), nodes: [{ state: 'COMMENTED', body: 'old', author: { login: 'a' } }] } } : { files: { pageInfo: info(false, 'f2'), nodes: [{ path: 'b', additions: 5, deletions: 0 }] } } } }
        : { data: { nodes: [node(1, { id: 'N1', reviews: { pageInfo: info(true, 'c1'), nodes: [{ state: 'APPROVED', body: 'new', author: { login: 'b' } }] }, files: { pageInfo: info(true, 'f1'), nodes: [{ path: 'a', additions: 1, deletions: 2 }] } })] } };
      return { ok: true, status: 200, json: async () => json };
    };
    return { f, bodies };
  };
  // @req FR:reactor/github-connection/read.window
  it('reads a list past its first window and keeps its order', async () => {
    const { f, bodies } = long();
    const facts = (await new GitHub('t', f).hydrate(['N1'])).get('https://github.com/o/r/pull/1')!;
    expect(facts.reviews.map((r) => r.body)).toEqual(['old', 'new']);
    expect(facts.files!.map((x) => x.path)).toEqual(['a', 'b']);
    expect(bodies.some((q) => q.includes('before: "c1"'))).toBe(true);
    expect(bodies.some((q) => q.includes('after: "f1"'))).toBe(true);
  });
  // The 60 threads of one PR over two pages of 30, 44 of them open.
  // @req FR:reactor/github-connection/read.window
  it('reads every review thread over two pages, so 44 open threads of 60 all count', async () => {
    const th = (i: number) => ({ isResolved: i >= 44, isOutdated: false, comments: { nodes: [{ body: `c${i}`, url: `u${i}`, author: { login: 'owner' } }] } });
    const page1 = Array.from({ length: 30 }, (_, i) => th(i));
    const page2 = Array.from({ length: 30 }, (_, i) => th(i + 30));
    const bodies: string[] = [];
    const f: Fetch = async (_u, init) => {
      const q = JSON.parse(init.body!).query as string;
      bodies.push(q);
      const json = q.includes('node(id:')
        ? { data: { node: { reviewThreads: { pageInfo: info(false, 't2'), nodes: page2 } } } }
        : { data: { nodes: [node(1, { id: 'N1', reviewThreads: { pageInfo: info(true, 't1'), nodes: page1 } })] } };
      return { ok: true, status: 200, json: async () => json };
    };
    const facts = (await new GitHub('t', f).hydrate(['N1'])).get('https://github.com/o/r/pull/1')!;
    expect(facts.threads).toHaveLength(60);
    expect(facts.threads!.filter((x) => !x.resolved)).toHaveLength(44);
    expect(bodies.some((q) => q.includes('after: "t1"'))).toBe(true);
  });
  // @req FR:reactor/github-connection/read.window.parallel
  it('reads the long lists of several PRs together, four at a time, and keeps each PR\'s own list', async () => {
    let open = 0; let most = 0;
    const f: Fetch = async (_u, init) => {
      const q = JSON.parse(init.body!).query as string;
      if (!q.includes('node(id:')) return { ok: true, status: 200, json: async () => ({ data: { nodes: Array.from({ length: 10 }, (_, i) => node(i + 1, { id: `N${i + 1}`, files: { pageInfo: info(true, `f${i + 1}`), nodes: [{ path: `a${i + 1}`, additions: 1, deletions: 0 }] } })) } }) };
      open++; most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      const n = /after: "f(\d+)"/.exec(q)![1]!;
      return { ok: true, status: 200, json: async () => ({ data: { node: { files: { pageInfo: info(false, 'x'), nodes: [{ path: `b${n}`, additions: 1, deletions: 0 }] } } } }) };
    };
    const out = await new GitHub('t', f).hydrate(Array.from({ length: 10 }, (_, i) => `N${i + 1}`));
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
    expect(out.get('https://github.com/o/r/pull/3')!.files!.map((x) => x.path)).toEqual(['a3', 'b3']);
  });
  // @req FR:reactor/github-connection/read.window.files
  it('reads the files of a huge PR only up to 1000, and still reads every page of the other lists', async () => {
    let fileCalls = 0;
    const page = (n: number, tag: string) => ({ pageInfo: { hasNextPage: true, hasPreviousPage: false, endCursor: `c${n}` }, nodes: Array.from({ length: 100 }, (_, i) => ({ path: `${tag}${n}-${i}`, additions: 1, deletions: 0 })) });
    const f: Fetch = async (_u, init) => {
      const q = JSON.parse(init.body!).query as string;
      if (!q.includes('node(id:')) return { ok: true, status: 200, json: async () => ({ data: { nodes: [node(1, { id: 'N1', files: page(0, 'f') })] } }) };
      fileCalls++;
      const n = Number(/after: "c(\d+)"/.exec(q)![1]) + 1;
      return { ok: true, status: 200, json: async () => ({ data: { node: { files: page(n, 'f') } } }) };
    };
    const out = await new GitHub('t', f).hydrate(['N1']);
    expect(fileCalls).toBe(9);
    expect(out.get('https://github.com/o/r/pull/1')!.files).toHaveLength(1000);
  });
  // @req FR:reactor/github-connection/read.gone.repo
  it('answers an empty list for a repo that is deleted, so its PRs leave the board, and answers nothing for a repo that failed some other way', async () => {
    const prs = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(1)] };
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { r0: { pullRequests: prs }, r1: null, r2: null }, errors: [{ type: 'NOT_FOUND', path: ['r1'], message: 'Could not resolve to a Repository with the name o/gone.' }, { type: 'FORBIDDEN', path: ['r2'], message: 'blocked' }] }) });
    const out = await new GitHub('t', f).repoSummaries(['o/r', 'o/gone', 'o/blocked']);
    expect(out.get('o/r')).toHaveLength(1);
    expect(out.get('o/gone')).toEqual([]);
    expect(out.has('o/blocked')).toBe(false);
  });
  // @req FR:reactor/github-connection/read.window.search
  it('says so when a GraphQL search runs past the most it reads', async () => {
    const page = Array.from({ length: 10 }, (_, i) => node(i + 1, { id: 'N' }));
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { search: { pageInfo: { hasNextPage: true, endCursor: 'x' }, nodes: page } } }) });
    await expect(new GitHub('t', f).search('q')).rejects.toThrow('More than 500');
  });
  // @req FR:reactor/github-connection/read.window
  it('fails with a message when a list page cannot be read', async () => {
    const f: Fetch = async (_u, init) => ({ ok: true, status: 200, json: async () => (JSON.parse(init.body!).query.includes('node(id:') ? { errors: [{ message: 'boom' }] } : { data: { nodes: [node(1, { id: 'N1', files: { pageInfo: info(true, 'f1'), nodes: [] } })] } }) });
    await expect(new GitHub('t', f).hydrate(['N1'])).rejects.toThrow('GitHub read failed: boom');
  });
  // @req FR:reactor/github-connection/read.window
  it('fails the read when a full read returns some nodes and an error', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { nodes: [null] }, errors: [{ message: 'node failed' }] }) });
    await expect(new GitHub('t', f).hydrate(['N1'])).rejects.toThrow('GitHub read failed: node failed');
  });
  // @req FR:reactor/github-connection/read.gone
  it('reads the other PRs when one PR is gone or blocked, and fails on any other error', async () => {
    const body = (errors: unknown[]) => ({ data: { nodes: [null, node(2, { id: 'N2', files: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] } })] }, errors });
    const gone = [{ type: 'NOT_FOUND', path: ['nodes', 0], message: 'Could not resolve to a node' }];
    const blocked = [{ type: 'FORBIDDEN', path: ['nodes', 0], message: 'Resource protected by organization SAML enforcement.' }];
    for (const errors of [gone, blocked]) {
      const f: Fetch = async () => ({ ok: true, status: 200, json: async () => body(errors) });
      const out = await new GitHub('t', f).hydrate(['N1', 'N2']);
      expect([...out.keys()]).toEqual(['https://github.com/o/r/pull/2']);
    }
    // An error that is not about one missing node still fails the read, and so does one on a node that has data.
    for (const errors of [[{ type: 'INTERNAL', path: ['nodes', 0], message: 'boom' }], [{ type: 'NOT_FOUND', path: ['nodes', 1], message: 'x' }], [{ type: 'NOT_FOUND', message: 'no path' }]]) {
      const f: Fetch = async () => ({ ok: true, status: 200, json: async () => body(errors) });
      await expect(new GitHub('t', f).hydrate(['N1', 'N2'])).rejects.toThrow('GitHub read failed');
    }
  });
  // @req FR:reactor/github-connection/read.window.search
  it('says so when one search matches more than GitHub returns', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ total_count: 1001, items: [] }) });
    await expect(new GitHub('t', f).searchLight('q')).rejects.toThrow('More than 1000');
  });
});

describe('search pace', () => {
  // @req FR:reactor/github-connection/read.page.pace
  it('waits between search requests', async () => {
    const times: number[] = [];
    const f: Fetch = async () => { times.push(Date.now()); return { ok: true, status: 200, json: async () => ({ total_count: 150, items: [] }) }; };
    await new GitHub('t', f, 0, new Map(), 120).searchLight('q');
    expect(times).toHaveLength(2);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(110);
  });
});

describe('readFactsLight excluded repos', () => {
  // @req FR:reactor/queue/mine.excluded
  it('reads no PR of an excluded repo', async () => {
    const item = (n: number, repo: string) => ({ node_id: `N${n}`, html_url: `https://github.com/${repo}/pull/${n}`, repository_url: `https://api.github.com/repos/${repo}`, number: n, title: `T${n}`, user: { login: 'me' }, created_at: 'c', updated_at: 'u', body: '', labels: [], assignees: [], pull_request: {} });
    const urls: string[] = [];
    const f: Fetch = async (url) => {
      urls.push(url);
      const json = async (): Promise<unknown> => (url.includes('/search/issues') ? { total_count: 2, items: [item(1, 'o/r'), item(2, 'o/skip')] } : {});
      return { ok: true, status: 200, json };
    };
    const facts = await readFactsLight(new GitHub('t', f), 'me', [], () => false, undefined, { exclude: ['O/Skip'] });
    expect(facts.map((x) => x.number)).toEqual([1]);
    expect(urls.some((u) => u.includes('/pulls/2'))).toBe(false);
  });
});

describe('Autopilot label per repo', () => {
  const LABEL = 'Status: 🤖 Autopilot';
  /** A fake GraphQL that answers the label of each alias from `has`; a repo not in `has` reads as null. */
  const gql = (has: Record<string, boolean>) => {
    const bodies: { query: string; variables: Record<string, unknown> }[] = [];
    const f: Fetch = async (url, init) => {
      if (!url.endsWith('/graphql')) return { ok: false, status: 404, json: async () => ({}) };
      const b = JSON.parse(init.body!) as { query: string; variables: Record<string, unknown> };
      bodies.push(b);
      const data: Record<string, unknown> = {};
      for (const m of b.query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
        const key = `${m[2]}/${m[3]}`;
        data[m[1]!] = key in has ? { label: has[key] ? { name: LABEL } : null } : null;
      }
      return { ok: true, status: 200, json: async () => ({ data }) };
    };
    return { f, bodies };
  };
  // @req FR:reactor/github-connection/read.autopilot
  it('asks for every repo in one batched GraphQL request with the configured label name', async () => {
    const { f, bodies } = gql({ 'a/b': true, 'c/d': false });
    const missing = await new AutopilotCache().missing(new GitHub('t', f, 0), ['a/b', 'C/D', 'a/b'], LABEL);
    expect([...missing]).toEqual(['c/d']);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.variables).toEqual({ l: LABEL });
    expect(bodies[0]!.query.match(/repository\(/g)).toHaveLength(2);
  });
  // @req FR:reactor/github-connection/read.autopilot.cache
  it('keeps each answer for 10 minutes and asks only for the repos with no fresh answer', async () => {
    let now = 0;
    const { f, bodies } = gql({ 'a/b': false, 'c/d': true });
    const cache = new AutopilotCache(10 * 60_000, () => now);
    const gh = new GitHub('t', f, 0);
    await cache.missing(gh, ['a/b'], LABEL);
    expect([...(await cache.missing(gh, ['a/b'], LABEL))]).toEqual(['a/b']);
    expect(bodies).toHaveLength(1);
    await cache.missing(gh, ['a/b', 'c/d'], LABEL);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.query).not.toContain('"a"');
    now = 10 * 60_000 + 1;
    await cache.missing(gh, ['a/b'], LABEL);
    expect(bodies).toHaveLength(3);
  });
  // @req FR:reactor/github-connection/read.autopilot.unknown
  it('counts a repo as having the label when the request fails or gives no answer, and asks again next time', async () => {
    const { f, bodies } = gql({});
    const cache = new AutopilotCache();
    expect([...(await cache.missing(new GitHub('t', f, 0), ['x/y'], LABEL))]).toEqual([]);
    await cache.missing(new GitHub('t', f, 0), ['x/y'], LABEL);
    expect(bodies).toHaveLength(2);
    const down: Fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    expect([...(await cache.missing(new GitHub('t', down, 0), ['x/y'], LABEL))]).toEqual([]);
    const limited: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ type: 'RATE_LIMITED', message: 'rate limit' }] }) });
    await expect(cache.missing(new GitHub('t', limited, 0), ['x/y'], LABEL)).rejects.toBeInstanceOf(RateLimitError);
  });
  // @req FR:reactor/github-connection/read.autopilot.set
  it('lets the host mark a repo as having the label', async () => {
    const { f, bodies } = gql({ 'a/b': false });
    const cache = new AutopilotCache();
    const gh = new GitHub('t', f, 0);
    expect([...(await cache.missing(gh, ['a/b'], LABEL))]).toEqual(['a/b']);
    cache.set('A/B', LABEL);
    expect([...(await cache.missing(gh, ['a/b'], LABEL))]).toEqual([]);
    expect(bodies).toHaveLength(1);
  });
  it('asks nothing for no repos and skips a name that is not owner/repo', async () => {
    const { f, bodies } = gql({});
    expect([...(await new AutopilotCache().missing(new GitHub('t', f, 0), ['bad name', 'x"/y'], LABEL))]).toEqual([]);
    expect(bodies).toHaveLength(0);
  });
});

describe('LabelCache', () => {
  /** A GraphQL answer: each repo's labels, matched to each flag search. */
  const gql = (labels: Record<string, string[] | null>) => {
    const bodies: { query: string }[] = [];
    const f: Fetch = async (_url, init) => {
      const b = JSON.parse(init.body ?? '{}') as { query: string };
      bodies.push(b);
      const data: Record<string, unknown> = {};
      for (const m of b.query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
        const all = labels[`${m[2]}/${m[3]}`];
        if (!all) { data[m[1]!] = null; continue; }
        const one = (w: string) => ({ nodes: all.filter((l) => l.toLowerCase().includes(w)).map((name) => ({ name })) });
        data[m[1]!] = { live: one('live'), blocker: one('blocker'), priority: one('priority'), stretch: one('stretch') };
      }
      return { ok: true, status: 200, json: async () => ({ data }) };
    };
    return { f, bodies };
  };
  // @req FR:reactor/github-connection/read.labels
  it('finds the flag labels of every repo in one request, in either label style', async () => {
    const { f, bodies } = gql({ 'a/b': ['Needs: Live test 🔬', 'Release: Blocker ⛔', 'release priority', 'release stretch'], 'c/d': ['release blocker', 'Priority: high'], 'e/f': [] });
    const got = await new LabelCache().flags(new GitHub('t', f, 0), ['a/b', 'C/D', 'e/f', 'a/b']);
    expect(Object.fromEntries(got)).toEqual({ 'a/b': ['live', 'blocker', 'priority', 'stretch'], 'c/d': ['blocker'], 'e/f': [] });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.query.match(/repository\(/g)).toHaveLength(3);
  });
  // @req FR:reactor/github-connection/read.labels.cache
  it('keeps each answer for 10 minutes and asks only for the repos with no fresh answer', async () => {
    let now = 0;
    const { f, bodies } = gql({ 'a/b': ['release blocker'], 'c/d': [] });
    const cache = new LabelCache(10 * 60_000, () => now);
    const gh = new GitHub('t', f, 0);
    await cache.flags(gh, ['a/b']);
    expect(Object.fromEntries(await cache.flags(gh, ['a/b']))).toEqual({ 'a/b': ['blocker'] });
    expect(bodies).toHaveLength(1);
    await cache.flags(gh, ['a/b', 'c/d']);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.query).not.toContain('"a"');
    now = 10 * 60_000 + 1;
    await cache.flags(gh, ['a/b']);
    expect(bodies).toHaveLength(3);
  });
  // @req FR:reactor/github-connection/read.labels.unknown
  it('gives no answer for a repo when the request fails or gives none, and asks again next time', async () => {
    const { f, bodies } = gql({ 'x/y': null });
    const cache = new LabelCache();
    expect((await cache.flags(new GitHub('t', f, 0), ['x/y'])).size).toBe(0);
    await cache.flags(new GitHub('t', f, 0), ['x/y']);
    expect(bodies).toHaveLength(2);
    const down: Fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    expect((await cache.flags(new GitHub('t', down, 0), ['x/y'])).size).toBe(0);
  });
  it('asks nothing for no repos and skips a name that is not owner/repo', async () => {
    const { f, bodies } = gql({});
    expect((await new LabelCache().flags(new GitHub('t', f, 0), ['bad name', 'x"/y'])).size).toBe(0);
    expect(bodies).toHaveLength(0);
  });
});

describe('adaptive pacing', () => {
  const rate = (remaining: number, limit = 5000, extra: Record<string, string> = {}) => ({ 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-limit': String(limit), 'x-ratelimit-resource': 'graphql', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3000), ...extra });
  const page = { data: { search: { issueCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } };
  /** Eight reads of one GraphQL search with a fake meter; answers the time they took and the waits. */
  async function run(remaining: number, gap: number) {
    const stats = { requests: 0, notModified: 0, requestMs: 0, paceMs: 0 };
    const f: Fetch = async () => ({ ok: true, status: 200, headers: hdr(rate(remaining)), json: async () => page });
    const gh = new GitHub('t', f, 0, new Map(), gap, stats as never);
    const began = Date.now();
    for (let i = 0; i < 8; i++) await gh.searchRepoNames('is:pr');
    return { ms: Date.now() - began, paceMs: stats.paceMs };
  }
  // @req FR:reactor/github-connection/read.pace.adaptive
  it('does not wait between reads while the quota is healthy', async () => {
    const r = await run(4800, 100);
    expect(r.paceMs).toBeLessThan(30);
    expect(r.ms).toBeLessThan(300);
  });
  // @req FR:reactor/github-connection/read.pace.adaptive
  it('waits between reads once under 30 percent of the quota is left', async () => {
    const r = await run(1000, 60);
    expect(r.paceMs).toBeGreaterThanOrEqual(7 * 30);
  });
  // @req FR:reactor/github-connection/read.pace.adaptive
  it('waits between reads when the quota is not known yet, so the first answers set the pace', async () => {
    const f: Fetch = async () => ({ ok: true, status: 200, headers: hdr({}), json: async () => page });
    const stats = { requests: 0, notModified: 0, requestMs: 0, paceMs: 0 };
    const gh = new GitHub('t', f, 0, new Map(), 40, stats as never);
    await gh.searchRepoNames('a');
    await gh.searchRepoNames('b');
    expect(stats.paceMs).toBeGreaterThanOrEqual(10);
  });
  // @req FR:reactor/github-connection/read.pace.adaptive
  it('honors Retry-After, and paces hard for a while after a secondary limit even with quota left', async () => {
    let n = 0;
    const f: Fetch = async () => (n++ === 0
      ? { ok: false, status: 403, headers: hdr(rate(4800, 5000, { 'retry-after': '7' })), json: async () => ({ message: 'secondary rate limit' }) }
      : { ok: true, status: 200, headers: hdr(rate(4800)), json: async () => page });
    const stats = { requests: 0, notModified: 0, requestMs: 0, paceMs: 0 };
    const gh = new GitHub('t', f, 0, new Map(), 40, stats as never);
    const before = Date.now();
    const err = await gh.searchRepoNames('a').catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).resetAt.getTime() - before).toBeGreaterThanOrEqual(6500);
    await gh.searchRepoNames('b');
    await gh.searchRepoNames('c');
    expect(stats.paceMs).toBeGreaterThanOrEqual(30);
  });
});

describe('a clock that is off', () => {
  // @req FR:reactor/github-connection/limit.stop.skew
  it('turns the reset time of GitHub into the time of this computer, when this clock is an hour ahead', async () => {
    const real = Date.now();
    const githubNow = real - 3_600_000;
    const resetAt = Math.floor((githubNow + 10 * 60_000) / 1000);
    const f: Fetch = async () => ({ ok: false, status: 403, headers: hdr({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetAt), date: new Date(githubNow).toUTCString() }), json: async () => ({ message: 'API rate limit exceeded' }) });
    const err = await new GitHub('t', f, 0).login().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    const wait = (err as RateLimitError).resetAt.getTime() - Date.now();
    // About ten minutes from now, not now.
    expect(wait).toBeGreaterThan(9 * 60_000);
    expect(wait).toBeLessThan(11 * 60_000);
  });
  // @req FR:reactor/github-connection/limit.stop.skew
  it('trusts the reset time as it is when the clock of the answer is not sent or is close', async () => {
    const reset = Math.floor(Date.now() / 1000) + 300;
    const f: Fetch = async () => ({ ok: false, status: 403, headers: hdr({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), json: async () => ({}) });
    const err = (await new GitHub('t', f, 0).login().catch((e) => e)) as RateLimitError;
    expect(Math.abs(err.resetAt.getTime() - reset * 1000)).toBeLessThan(1500);
  });
});

describe('the status of a repo named in full', () => {
  const answer = (status: number, body: unknown = {}): Fetch => async () => ({ ok: status < 300, status, headers: hdr({}), json: async () => body });
  // @req FR:reactor/github-connection/read.moved
  it('says ok, moved to the new name, or gone, and throws for a failure that says nothing of the repo', async () => {
    expect(await new GitHub('t', answer(200, { full_name: 'Acme/App' }), 0).repoStatus('acme/app')).toEqual({ state: 'ok' });
    expect(await new GitHub('t', answer(200, { full_name: 'newco/app' }), 0).repoStatus('acme/app')).toEqual({ state: 'moved', to: 'newco/app' });
    expect(await new GitHub('t', answer(404), 0).repoStatus('acme/app')).toMatchObject({ state: 'gone', cause: expect.stringContaining('not found') });
    expect(await new GitHub('t', answer(410), 0).repoStatus('acme/app')).toMatchObject({ state: 'gone', cause: expect.stringContaining('deleted') });
    expect(await new GitHub('t', answer(451), 0).repoStatus('acme/app')).toMatchObject({ state: 'gone', cause: expect.stringContaining('blocked') });
    await expect(new GitHub('t', answer(401), 0).repoStatus('acme/app')).rejects.toThrow('401');
    await expect(new GitHub('t', answer(502), 0).repoStatus('acme/app')).rejects.toThrow('502');
    await expect(new GitHub('t', answer(200, {}), 0).repoStatus('bad name')).rejects.toThrow();
  });
});
