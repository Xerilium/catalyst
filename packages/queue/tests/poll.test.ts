import { describe, expect, it } from 'vitest';
import { GitHub, RateLimitError, type Fetch, type ReadStats } from '../src/github';
import { POLL_DEFAULTS, Poller, readFactsPolled } from '../src/poll';

/** One PR of the fake GitHub. */
interface FakePr { number: number; updatedAt: string; head: string; rollup: string | null; draft?: boolean; labels?: string[]; checks?: { name: string; status: string; conclusion?: string | null; started_at?: string; completed_at?: string }[] }
const MIN = 60_000;
const T0 = Date.parse('2026-12-17T12:00:00Z');

/** A fake GitHub: owner search, the conditional PR gate, repo summaries, the full read, and CI. Every request is logged. */
function fakeGitHub(repos: Record<string, FakePr[]>) {
  const log: string[] = [];
  const version: Record<string, number> = Object.fromEntries(Object.keys(repos).map((r) => [r, 1]));
  let limitNext = false;
  let headers: Record<string, string> = {};
  const res = (status: number, body: unknown, h: Record<string, string> = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (n: string) => ({ ...headers, ...h })[n.toLowerCase()] ?? null }, json: async () => body });
  const node = (repo: string, p: FakePr) => ({
    id: `${repo}#${p.number}`, url: `https://github.com/${repo}/pull/${p.number}`, number: p.number, title: `t${p.number}`, createdAt: '2026-12-01T00:00:00Z', updatedAt: p.updatedAt, headRefOid: p.head, isDraft: !!p.draft, mergeable: 'MERGEABLE', reviewDecision: null, body: '',
    author: { login: 'me' }, repository: { nameWithOwner: repo }, labels: { nodes: (p.labels ?? []).map((name) => ({ name })) }, reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: p.rollup ? { state: p.rollup } : null, committedDate: p.updatedAt } }] },
    assignees: { nodes: [] }, reviewRequests: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] }, files: { nodes: [] },
  });
  const find = (id: string) => { const [repo, n] = id.split('#'); const p = repos[repo!]!.find((x) => x.number === Number(n)); return p ? node(repo!, p) : null; };
  const fetch: Fetch = async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    if (limitNext) { limitNext = false; log.push(`LIMIT ${path}`); return res(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((T0 + 30 * MIN) / 1000) }); }
    if (path.startsWith('/search/issues')) {
      log.push('search');
      const items = Object.entries(repos).flatMap(([repo, prs]) => prs.map((p) => ({ node_id: `${repo}#${p.number}`, html_url: `https://github.com/${repo}/pull/${p.number}`, repository_url: `https://api.github.com/repos/${repo}`, number: p.number, title: '', pull_request: {}, updated_at: p.updatedAt })));
      const page = Number(new URL(url).searchParams.get('page') ?? 1);
      return res(200, { total_count: items.length, items: items.slice((page - 1) * 100, page * 100) });
    }
    const gate = path.match(/^\/repos\/([^/]+\/[^/]+)\/pulls\?state=all/);
    if (gate) {
      const etag = `"v${version[gate[1]!]}"`;
      if (init.headers['If-None-Match'] === etag) { log.push(`gate304 ${gate[1]}`); return res(304, null); }
      log.push(`gate ${gate[1]}`);
      return res(200, [], { etag });
    }
    if (path === '/graphql') {
      const q = JSON.parse(init.body!) as { query: string; variables?: { ids?: string[] } };
      if (q.variables?.ids) { log.push(`hydrate ${q.variables.ids.length}`); return res(200, { data: { nodes: q.variables.ids.map(find) } }, { 'x-ratelimit-resource': 'graphql' }); }
      const asked = [...q.query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequests\(states: OPEN, first: (\d+)[^)]*?(?:after: "(\d+)")?\)/g)];
      log.push(`summary ${asked.map((a) => `${a[2]}/${a[3]}`).join(',')}`);
      const data = Object.fromEntries(asked.map(([, alias, o, n, size, after]) => {
        const all = (repos[`${o}/${n}`] ?? []).map((p) => node(`${o}/${n}`, p));
        const from = Number(after ?? 0);
        const page = all.slice(from, from + Number(size));
        return [alias, { pullRequests: { pageInfo: { hasNextPage: from + page.length < all.length, endCursor: String(from + page.length) }, nodes: page } }];
      }));
      return res(200, { data }, { 'x-ratelimit-resource': 'graphql' });
    }
    const ci = path.match(/^\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/(check-runs|status)/);
    if (ci) {
      log.push(`${ci[3]} ${ci[1]}`);
      const p = repos[ci[1]!]!.find((x) => x.head === ci[2]);
      return ci[3] === 'status' ? res(200, { statuses: [] }) : res(200, { check_runs: p?.checks ?? [] });
    }
    log.push(`404 ${path}`);
    return res(404, {});
  };
  return {
    fetch, log,
    /** Something changed in a repo: the gate answers 200 once. */
    touch: (repo: string) => { version[repo]!++; },
    limitNext: () => { limitNext = true; },
    setHeaders: (h: Record<string, string>) => { headers = h; },
  };
}

const prs = (n: number, o: Partial<FakePr> = {}): FakePr[] => Array.from({ length: n }, (_, i) => ({ number: i + 1, updatedAt: '2026-12-17T10:00:00Z', head: `h${i + 1}`, rollup: 'SUCCESS', ...o }));
const clock = (start = T0) => { let t = start; return { now: () => t, advance: (ms: number) => { t += ms; } }; };
const count = (log: string[], kind: string) => log.filter((l) => l.startsWith(kind)).length;

describe('readFactsPolled', () => {
  const setup = (repos: Record<string, FakePr[]>, opts = {}) => {
    const gh = fakeGitHub(repos);
    const c = clock();
    const poll = new Poller({ ...opts }, c.now, {}, () => 0.5);
    const stats: ReadStats = { requests: 0, notModified: 0 };
    const client = new GitHub('t', gh.fetch, 0, new Map(), 0, stats, poll.budget);
    const read = (force = false) => readFactsPolled(client, poll, { user: 'me', owners: ['o'], keep: () => true, force });
    return { gh, c, poll, stats, read };
  };

  // @req FR:reactor/github-connection/poll.repo
  // @req FR:reactor/github-connection/poll.manual
  // @req FR:reactor/github-connection/poll.discover
  it('reads N repos with M PRs in a bounded number of calls, never per PR for the list', async () => {
    const repos = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`o/r${i}`, prs(30)]));
    const { gh, read } = setup(repos);
    const facts = await read(true);
    expect(facts).toHaveLength(180);
    // 3 searches of 2 pages, 2 summaries (4 repos a group), 9 full reads of 20, then 2 CI reads a PR.
    expect(count(gh.log, 'search')).toBe(6);
    expect(count(gh.log, 'summary')).toBe(2);
    expect(count(gh.log, 'hydrate')).toBe(9);
    expect(count(gh.log, 'gate')).toBe(0);
    expect(gh.log.length).toBeLessThanOrEqual(6 + Math.ceil(6 / 4) + Math.ceil(180 / 20) + 2 * 180);
  });

  // @req FR:reactor/github-connection/poll.gate
  // @req FR:reactor/github-connection/poll.gate.skip
  // @req FR:reactor/github-connection/poll.due
  it('costs one free 304 a repo when nothing changed', async () => {
    const repos = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`o/r${i}`, prs(30)]));
    const { gh, c, stats, read } = setup(repos);
    await read(true);
    c.advance(3 * MIN);
    await read();
    // The first gate read of a repo stores its ETag.
    gh.log.length = 0; stats.requests = 0; stats.notModified = 0;
    c.advance(3 * MIN);
    const facts = await read();
    expect(facts).toHaveLength(180);
    expect(gh.log).toEqual(Object.keys(repos).map((r) => `gate304 ${r}`));
    expect(stats).toEqual({ requests: 6, notModified: 6 });
  });

  // @req FR:reactor/github-connection/poll.changed
  it('reads full facts only for the PRs that changed, and only CI when only CI changed', async () => {
    const repos = { 'o/a': prs(30), 'o/b': prs(30) };
    const { gh, c, read } = setup(repos);
    await read(true);
    c.advance(3 * MIN); await read();
    repos['o/a'][4] = { ...repos['o/a'][4]!, updatedAt: '2026-12-17T12:01:00Z', labels: ['new'] };
    repos['o/a'][7] = { ...repos['o/a'][7]!, rollup: 'FAILURE' };
    gh.touch('o/a');
    gh.log.length = 0;
    c.advance(3 * MIN);
    const facts = await read();
    expect(gh.log.slice(0, 4)).toEqual(['gate o/a', 'gate304 o/b', 'summary o/a', 'hydrate 1']);
    expect(gh.log.slice(4).sort()).toEqual(['check-runs o/a', 'check-runs o/a', 'status o/a', 'status o/a']);
    expect(facts.find((f) => f.number === 5 && f.repo === 'o/a')?.labels).toEqual(['new']);
  });

  // @req FR:reactor/github-connection/poll.changed.closed
  it('drops a PR that is no longer open', async () => {
    const repos = { 'o/a': prs(3) };
    const { gh, c, read } = setup(repos);
    await read(true);
    repos['o/a'].splice(1, 1);
    gh.touch('o/a');
    c.advance(3 * MIN);
    expect((await read()).map((f) => f.number)).toEqual([1, 3]);
  });

  // @req FR:reactor/github-connection/poll.repo.page
  it('pages a repo past 100 open PRs', async () => {
    const { gh, read } = setup({ 'o/big': prs(230) });
    expect(await read(true)).toHaveLength(230);
    expect(gh.log.filter((l) => l.startsWith('summary'))).toEqual(['summary o/big', 'summary o/big', 'summary o/big']);
  });

  // @req FR:reactor/github-connection/poll.discover
  it('searches for repos once a discovery interval, and on a manual refresh', async () => {
    const { gh, c, read } = setup({ 'o/a': prs(1) });
    await read();
    c.advance(5 * MIN); await read();
    expect(count(gh.log, 'search')).toBe(3);
    c.advance(6 * MIN); await read();
    expect(count(gh.log, 'search')).toBe(6);
    await read(true);
    expect(count(gh.log, 'search')).toBe(9);
  });

  // @req FR:reactor/github-connection/poll.manual
  it('reads every repo on a manual refresh, whatever its next check', async () => {
    const { gh, read } = setup({ 'o/a': prs(1), 'o/b': prs(1) });
    await read(true);
    gh.log.length = 0;
    await read();
    expect(gh.log).toEqual([]);
    await read(true);
    expect(gh.log.filter((l) => l.startsWith('summary'))).toEqual(['summary o/a,o/b']);
  });

  // @req FR:reactor/github-connection/limit.stop
  it('stops at a rate limit, so the host holds', async () => {
    const { gh, read } = setup({ 'o/a': prs(1) });
    await read(true);
    gh.limitNext();
    await expect(read(true)).rejects.toBeInstanceOf(RateLimitError);
  });

  // @req FR:reactor/github-connection/poll.budget
  // @req FR:reactor/github-connection/poll.budget.guard
  it('tracks the quota and defers scheduled reads to the reset when under 10% is left; a manual refresh still reads', async () => {
    const { gh, c, poll, read } = setup({ 'o/a': prs(1) });
    gh.setHeaders({ 'x-ratelimit-remaining': '300', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': String((T0 + 40 * MIN) / 1000) });
    await read(true);
    expect(poll.budget.graphql).toEqual({ remaining: 300, limit: 5000, resetAt: new Date(T0 + 40 * MIN).toISOString() });
    gh.log.length = 0;
    c.advance(20 * MIN);
    await read();
    expect(gh.log).toEqual([]);
    expect(poll.view().heldUntil).toBe(new Date(T0 + 40 * MIN).toISOString());
    await read(true);
    expect(count(gh.log, 'summary')).toBe(1);
  });

  // @req FR:reactor/github-connection/poll.learn
  it('learns check durations from completed runs', async () => {
    const run = { name: 'build', status: 'completed', conclusion: 'success', started_at: '2026-12-17T09:00:00Z', completed_at: '2026-12-17T09:06:00Z' };
    const { poll, read } = setup({ 'o/a': prs(1, { checks: [run] }) });
    await read(true);
    expect(poll.duration('o/a', 'build')).toBe(6 * MIN);
    expect(poll.saved().durations).toEqual({ 'o/a\nbuild': [6 * MIN] });
    expect(new Poller({}, Date.now, poll.saved()).duration('O/A', 'build')).toBe(6 * MIN);
  });
});

describe('Poller timing', () => {
  /** A poller with one repo of one PR whose CI state is set by the test. */
  const one = (checks: { name: string; state: 'pending' | 'pass'; startedAt?: string }[], learned: Record<string, number[]> = {}) => {
    const c = clock();
    const poll = new Poller({}, c.now, { durations: learned }, () => 0.5);
    poll.setRepos(['o/a'], c.now());
    poll.track('o/a', { url: 'u', repo: 'o/a', number: 1, title: '', author: '', draft: false, createdAt: '', updatedAt: '', headOid: 'h', body: '', labels: [], assignees: [], requested: [], reviews: [], mergeable: 'MERGEABLE', checks }, checks.some((x) => x.state === 'pending') ? 'PENDING' : 'SUCCESS', c.now());
    return { c, poll, next: (changed = false) => { poll.schedule('o/a', c.now(), changed); return poll.nextAt('o/a')! - c.now(); } };
  };

  // @req FR:reactor/github-connection/poll.due.idle
  it('checks an idle repo every 2 minutes, then doubles after 3 checks with no change, up to 15 minutes', () => {
    const { next } = one([]);
    expect([next(), next(), next(), next(), next(), next(), next()]).toEqual([2, 2, 2, 4, 8, 15, 15].map((m) => m * MIN));
    expect(next(true)).toBe(2 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.ci
  it('checks a repo with running CI at the expected finish of its earliest check, learned per repo', () => {
    const { next } = one([{ name: 'build', state: 'pending', startedAt: new Date(T0 - 2 * MIN).toISOString() }, { name: 'e2e', state: 'pending', startedAt: new Date(T0).toISOString() }], { 'o/a\nbuild': [6 * MIN], 'o/a\ne2e': [20 * MIN] });
    expect(next()).toBe(4 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.ci
  it('uses 10 minutes for a check with no learned time, and never goes under the fast floor', () => {
    expect(one([{ name: 'x', state: 'pending', startedAt: new Date(T0 - 3 * MIN).toISOString() }]).next()).toBe(7 * MIN);
    expect(one([{ name: 'x', state: 'pending', startedAt: new Date(T0 - 9.9 * MIN).toISOString() }]).next()).toBe(POLL_DEFAULTS.fastFloorMs);
  });

  // @req FR:reactor/github-connection/poll.due.ci.late
  it('checks a late check again after half the time it is late, from the floor up to 5 minutes', () => {
    const late = (m: number) => one([{ name: 'x', state: 'pending', startedAt: new Date(T0 - (10 + m) * MIN).toISOString() }]).next();
    expect(late(4)).toBe(2 * MIN);
    expect(late(0.5)).toBe(POLL_DEFAULTS.fastFloorMs);
    expect(late(30)).toBe(5 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.jitter
  it('moves each next check by up to 10% at random', () => {
    const at = (r: number) => { const c = clock(); const p = new Poller({}, c.now, {}, () => r); p.setRepos(['o/a'], c.now()); p.schedule('o/a', c.now(), true); return p.nextAt('o/a')! - c.now(); };
    expect(at(0)).toBe(Math.round(0.9 * 2 * MIN));
    expect(at(1)).toBe(Math.round(1.1 * 2 * MIN));
    expect(at(0.5)).toBe(2 * MIN);
  });

  // @req FR:reactor/github-connection/poll.view
  it('gives each repo its last and next check and the budget', () => {
    const { c, poll, next } = one([]);
    next();
    poll.budget.core = { remaining: 4000, limit: 5000, resetAt: 'x' };
    expect(poll.view()).toEqual({ repos: [{ repo: 'o/a', checkedAt: new Date(c.now()).toISOString(), nextAt: new Date(c.now() + 2 * MIN).toISOString(), running: 0 }], budget: { core: { remaining: 4000, limit: 5000, resetAt: 'x' } } });
  });
});
