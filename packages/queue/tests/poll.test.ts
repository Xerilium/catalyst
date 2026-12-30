import { describe, expect, it } from 'vitest';
import { GitHub, RateLimitError, type Fetch, type ReadStats } from '../src/github';
import { POLL_DEFAULTS, Poller, readFactsPolled, type PollSaved } from '../src/poll';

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
      const q = JSON.parse(init.body!) as { query: string; variables?: { ids?: string[]; q?: string; after?: string | null } };
      if (q.variables?.ids) { log.push(`hydrate ${q.variables.ids.length}`); return res(200, { data: { nodes: q.variables.ids.map(find) } }, { 'x-ratelimit-resource': 'graphql' }); }
      // One search of many repos, 100 PRs a page. @req FR:reactor/github-connection/poll.mass
      if (q.variables && 'q' in q.variables && !/repo:/.test(String(q.variables.q))) {
        // The discovery: the repos of the open PRs, 100 PRs a page. @req FR:reactor/github-connection/poll.discover.graphql
        log.push('search');
        const all = Object.entries(repos).flatMap(([repo, list]) => list.map((p) => node(repo, p)));
        const from = Number(q.variables.after ?? 0);
        const page = all.slice(from, from + 100);
        return res(200, { data: { search: { issueCount: all.length, pageInfo: { hasNextPage: from + page.length < all.length, endCursor: String(from + page.length) }, nodes: page } } }, { 'x-ratelimit-resource': 'graphql' });
      }
      if (q.variables && 'q' in q.variables) {
        const names = [...String((q.variables as { q: string }).q).matchAll(/repo:(\S+)/g)].map((m) => m[1]!);
        const all = names.flatMap((r) => (repos[r] ?? []).map((p) => node(r, p)));
        const from = Number((q.variables as { after?: string | null }).after ?? 0);
        const page = all.slice(from, from + 100);
        log.push(`msearch ${names.length}`);
        return res(200, { data: { search: { issueCount: all.length, pageInfo: { hasNextPage: from + page.length < all.length, endCursor: String(from + page.length) }, nodes: page } } }, { 'x-ratelimit-resource': 'graphql' });
      }
      // CI of many PRs in one request. @req FR:reactor/github-connection/read.ci.batch
      const ci = [...q.query.matchAll(/(p\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)];
      if (ci.length) {
        log.push(`ci ${ci.length}`);
        const data = Object.fromEntries(ci.map(([, alias, o, n, num]) => {
          const p = (repos[`${o}/${n}`] ?? []).find((x) => x.number === Number(num));
          const contexts = (p?.checks ?? []).map((c) => ({ __typename: 'CheckRun', name: c.name, status: c.status.toUpperCase(), conclusion: c.conclusion ? c.conclusion.toUpperCase() : null, startedAt: c.started_at, completedAt: c.completed_at }));
          return [alias, p ? { pullRequest: { commits: { nodes: [{ commit: { oid: p.head, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: contexts } } } }] } } } : { pullRequest: null }];
        }));
        return res(200, { data }, { 'x-ratelimit-resource': 'graphql' });
      }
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
    const poll = new Poller({ fullPerRead: 10_000, ...opts }, c.now, {}, () => 0.5);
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

  // @req FR:reactor/github-connection/poll.view.scope
  it('reads only the repos in view on a manual refresh, with no search, and the changed PRs of the view in their own first call', async () => {
    const repos = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`o/r${i}`, prs(3)]));
    const gh = fakeGitHub(repos);
    const c = clock();
    const poll = new Poller({}, c.now, {}, () => 0.5);
    const client = new GitHub('t', gh.fetch, 0, new Map(), 0, { requests: 0, notModified: 0 }, poll.budget);
    const read = (force: boolean, view?: string[]) => readFactsPolled(client, poll, { user: 'me', owners: ['o'], keep: () => true, force, ...(view ? { view } : {}) });
    await read(true);
    const searches = count(gh.log, 'search');
    const summaries = count(gh.log, 'summary');
    const hydrates = count(gh.log, 'hydrate');
    // PR 1 and PR 2 of r0 changed, and a PR of r1 too; only r0 is in view, and PR 2 is the one in view.
    for (const [r, i] of [['o/r0', 0], ['o/r0', 1], ['o/r1', 0]] as const) { repos[r]![i]!.updatedAt = '2026-12-18T10:00:00Z'; repos[r]![i]!.head = `new${i}`; }
    const facts = await read(true, ['o/r0#2']);
    expect(facts).toHaveLength(9);
    expect(count(gh.log, 'search')).toBe(searches);
    expect(count(gh.log, 'summary') - summaries).toBe(1);
    // One call for the PR in view, one for the other changed PR of the same repo; r1 is not read.
    expect(count(gh.log, 'hydrate') - hydrates).toBe(2);
  });

  // @req FR:reactor/github-connection/poll.gate
  // @req FR:reactor/github-connection/poll.mass
  it('reads 14 due repos with one search for all of them, 100 PRs a page, and no gate or per-repo summary', async () => {
    const repos = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`o/r${i}`, prs(10)]));
    const { gh, read } = setup(repos);
    const facts = await read(true);
    expect(facts).toHaveLength(140);
    // 140 PRs: 2 pages in one group of repos (240 characters hold 14 repos), then 7 full reads of 20 and 7 CI requests of 20.
    expect(count(gh.log, 'msearch')).toBe(2);
    expect(count(gh.log, 'summary')).toBe(0);
    expect(count(gh.log, 'gate')).toBe(0);
    expect(count(gh.log, 'check-runs')).toBe(0);
  });
  // @req FR:reactor/github-connection/poll.mass
  it('drops a PR that closed and a repo with no open PR when a search reads many repos', async () => {
    const repos: Record<string, FakePr[]> = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`o/r${i}`, prs(2)]));
    const { c, read } = setup(repos, { discoverMs: 60 * MIN });
    expect(await read(true)).toHaveLength(26);
    repos['o/r1'] = [];
    repos['o/r2'] = [repos['o/r2']![0]!];
    c.advance(70 * MIN);
    expect((await read()).filter((x) => x.repo === 'o/r1')).toHaveLength(0);
    expect((await read(true)).filter((x) => x.repo === 'o/r2')).toHaveLength(1);
  });
  // @req FR:reactor/github-connection/poll.gate.skip
  // @req FR:reactor/github-connection/poll.due
  it('costs one free 304 a repo when nothing changed', async () => {
    const repos = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`o/r${i}`, prs(30)]));
    const { gh, c, stats, read } = setup(repos, { discoverMs: 60 * MIN });
    await read(true);
    c.advance(6 * MIN);
    await read();
    // The first gate read of a repo stores its ETag.
    gh.log.length = 0; stats.requests = 0; stats.notModified = 0;
    // The second quiet check is on the 15-minute rung.
    c.advance(16 * MIN);
    const facts = await read();
    expect(facts).toHaveLength(180);
    expect(gh.log).toEqual(Object.keys(repos).map((r) => `gate304 ${r}`));
    expect(stats).toEqual({ requests: 6, notModified: 6 });
  });

  // @req FR:reactor/github-connection/poll.changed
  it('reads full facts only for the PRs that changed, and only CI when only CI changed', async () => {
    const repos = { 'o/a': prs(30), 'o/b': prs(30) };
    const { gh, c, read } = setup(repos, { discoverMs: 60 * MIN });
    await read(true);
    c.advance(6 * MIN); await read();
    repos['o/a'][4] = { ...repos['o/a'][4]!, updatedAt: '2026-12-17T12:01:00Z', labels: ['new'] };
    repos['o/a'][7] = { ...repos['o/a'][7]!, rollup: 'FAILURE' };
    gh.touch('o/a');
    gh.log.length = 0;
    c.advance(16 * MIN);
    const facts = await read();
    expect(gh.log.slice(0, 4)).toEqual(['gate o/a', 'gate304 o/b', 'summary o/a', 'hydrate 1']);
    // The two PRs that need CI go in one request, not two REST reads each. @req FR:reactor/github-connection/read.ci.batch
    expect(gh.log.slice(4)).toEqual(['ci 2']);
    expect(facts.find((f) => f.number === 5 && f.repo === 'o/a')?.labels).toEqual(['new']);
  });

  // @req FR:reactor/github-connection/poll.catchup
  // @req FR:reactor/github-connection/poll.due.never
  it('checks every repo after an 8-hour sleep gap, and a change found then is read', async () => {
    const repos = { 'o/a': prs(2), 'o/b': prs(2) };
    const { gh, c, poll, read } = setup(repos, { discoverMs: 24 * 60 * MIN });
    await read(true);
    c.advance(6 * MIN); await read();
    c.advance(8 * 60 * MIN);
    repos['o/b'][0] = { ...repos['o/b'][0]!, updatedAt: '2026-12-17T20:00:00Z' };
    gh.touch('o/b');
    gh.log.length = 0;
    poll.catchUp(c.now());
    await read();
    // Past the max since its last GraphQL read, the quiet repo is read too.
    expect(gh.log.slice(0, 3)).toEqual(['gate304 o/a', 'gate o/b', 'summary o/a,o/b']);
    expect(gh.log).toContain('hydrate 1');
  });

  // @req FR:reactor/github-connection/poll.changed.closed
  it('drops a PR that is no longer open', async () => {
    const repos = { 'o/a': prs(3) };
    const { gh, c, read } = setup(repos);
    await read(true);
    repos['o/a'].splice(1, 1);
    gh.touch('o/a');
    c.advance(6 * MIN);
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
    const { gh, c, poll, read } = setup({ 'o/a': prs(1) });
    await read();
    c.advance(5 * MIN); await read();
    expect(count(gh.log, 'search')).toBe(3);
    c.advance(6 * MIN); await read();
    await poll.discovering;
    expect(count(gh.log, 'search')).toBe(6);
    await read(true);
    expect(count(gh.log, 'search')).toBe(9);
  });

  // @req FR:reactor/github-connection/poll.discover.after
  it('answers a read before a due discovery ends, and waits for it on the first read and on a manual refresh', async () => {
    const { gh, c, poll, read } = setup({ 'o/a': prs(1) });
    await read();
    expect(poll.discovering).toBeUndefined();
    expect(count(gh.log, 'search')).toBe(3);
    c.advance(11 * MIN);
    const before = count(gh.log, 'search');
    await read();
    // The read answered with most searches of the discovery still to run.
    expect(poll.discovering).toBeDefined();
    expect(count(gh.log, 'search')).toBeLessThan(before + 3);
    await poll.discovering;
    expect(count(gh.log, 'search')).toBe(before + 3);
    expect(poll.discovering).toBeUndefined();
    c.advance(11 * MIN); await read();
    const pending = poll.discovering;
    await read(true);
    expect(poll.discovering).toBeUndefined();
    await pending;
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

describe('Poller learned run time', () => {
  const DAY = 86_400_000;
  const samples = (...m: number[]) => ({ 'o/a\nbuild': m.map((x) => x * MIN), 'o/a\ne2e': [] });
  const learned = (m: number[], opts = {}) => {
    const poll = new Poller(opts, () => T0, { durations: samples(...m) });
    const seen: unknown[] = [];
    poll.onRuntime = (c) => seen.push(c);
    return { poll, seen };
  };

  // @req FR:reactor/github-connection/poll.runtime
  it('learns the average and the 80th percentile of a repo, with the first value as a change with no percent', () => {
    const { poll, seen } = learned([2, 4, 6, 8, 10]);
    poll.refreshRuntimes(T0);
    expect(poll.repoRuntime('O/A')).toMatchObject({ avg: 6 * MIN, p80: 10 * MIN, n: 5 });
    expect(seen).toMatchObject([{ repo: 'o/a', to: { p80: 10 * MIN }, notify: false }]);
    expect((seen[0] as { pct?: number }).pct).toBeUndefined();
  });

  // @req FR:reactor/github-connection/poll.runtime
  it('learns nothing from fewer than 3 samples', () => {
    const { poll, seen } = learned([2, 4]);
    poll.refreshRuntimes(T0);
    expect(poll.repoRuntime('o/a')).toBeUndefined();
    expect(seen).toEqual([]);
  });

  // @req FR:reactor/github-connection/poll.runtime
  it('computes a repo at most once a day, keeps it across restarts, and notifies only past the set percent', () => {
    const { poll, seen } = learned([5, 5, 5, 5, 5]);
    poll.refreshRuntimes(T0);
    const again = new Poller({}, () => T0, poll.saved());
    expect(again.repoRuntime('o/a')?.p80).toBe(5 * MIN);
    // Slower runs inside the day change nothing.
    poll.learn('o/a', 'build', 20 * MIN); poll.learn('o/a', 'build', 20 * MIN); poll.learn('o/a', 'build', 20 * MIN);
    poll.refreshRuntimes(T0 + DAY - 1);
    expect(poll.repoRuntime('o/a')?.p80).toBe(5 * MIN);
    poll.refreshRuntimes(T0 + DAY);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({ from: { p80: 5 * MIN }, to: { p80: 20 * MIN }, pct: 300, notify: true });
  });

  // @req FR:reactor/github-connection/poll.runtime
  it('does not notify for a change at or under the set percent, and records no change for the same value', () => {
    const { poll, seen } = learned([10, 10, 10, 10, 10], { runtimeChangePct: 30 });
    poll.refreshRuntimes(T0);
    poll.learn('o/a', 'build', 12 * MIN); poll.learn('o/a', 'build', 12 * MIN); poll.learn('o/a', 'build', 12 * MIN); poll.learn('o/a', 'build', 12 * MIN); poll.learn('o/a', 'build', 12 * MIN);
    poll.refreshRuntimes(T0 + DAY);
    expect(seen[1]).toMatchObject({ pct: 20, notify: false });
    poll.refreshRuntimes(T0 + 2 * DAY);
    expect(seen).toHaveLength(2);
  });

  // @req FR:reactor/github-connection/poll.runtime
  it('rechecks pending CI with no learned check time after the repo p80 rather than the fixed 10 minutes', () => {
    const c = { now: T0 };
    const poll = new Poller({}, () => c.now, { durations: samples(3, 3, 3) }, () => 0.5);
    poll.setRepos(['o/a'], c.now);
    poll.track('o/a', { url: 'u', repo: 'o/a', number: 1, title: '', author: '', draft: false, createdAt: '', updatedAt: '', headOid: 'h', body: '', labels: [], assignees: [], requested: [], reviews: [], mergeable: 'MERGEABLE', checks: [{ name: 'other', state: 'pending', startedAt: new Date(T0).toISOString() }] } as never, 'PENDING', c.now);
    poll.schedule('o/a', c.now, false);
    expect(poll.nextAt('o/a')! - c.now).toBe(3 * MIN);
  });
});

describe('Poller timing', () => {
  /** A poller with one repo of one PR whose CI state is set by the test. */
  const one = (checks: { name: string; state: 'pending' | 'pass'; startedAt?: string }[], saved: PollSaved = {}) => {
    const c = clock();
    const poll = new Poller({}, c.now, saved, () => 0.5);
    poll.setRepos(['o/a'], c.now());
    poll.track('o/a', { url: 'u', repo: 'o/a', number: 1, title: '', author: '', draft: false, createdAt: '', updatedAt: '', headOid: 'h', body: '', labels: [], assignees: [], requested: [], reviews: [], mergeable: 'MERGEABLE', checks }, checks.some((x) => x.state === 'pending') ? 'PENDING' : 'SUCCESS', c.now());
    return { c, poll, next: (changed = false) => { poll.schedule('o/a', c.now(), changed); const d = poll.nextAt('o/a')! - c.now(); c.advance(d); return d; } };
  };
  const mins = (xs: number[]) => xs.map((m) => m * MIN);
  const run = (next: (changed?: boolean) => number, n: number) => Array.from({ length: n }, () => next());

  // @req FR:reactor/github-connection/poll.due.idle
  it('checks once at 5 minutes after a change, then twice at 15, 3 times at 30, 4 times at 45, then at 60 minutes', () => {
    const { next } = one([]);
    expect([next(true), ...run(next, 11)]).toEqual(mins([5, 15, 15, 30, 30, 30, 45, 45, 45, 45, 60, 60]));
    expect(next(true)).toBe(5 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.never
  it('keeps polling at the 60-minute cap through 10 idle hours, and never stops', () => {
    const { c, next } = one([]);
    const start = c.now();
    const gaps: number[] = [next(true)];
    while (c.now() - start < 10 * 60 * MIN) gaps.push(next());
    expect(Math.max(...gaps)).toBe(60 * MIN);
    expect(gaps.slice(-5)).toEqual(mins([60, 60, 60, 60, 60]));
    expect(gaps.length).toBeGreaterThanOrEqual(15);
    // Still scheduled after the run: the next check is never more than the cap away.
    expect(next()).toBe(60 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.quiet
  it('skips rungs for a repo that changes rarely, from the second check after a change', () => {
    const weekly = one([], { gaps: { 'o/a': [7 * 24 * 60 * MIN, 6 * 24 * 60 * MIN, 8 * 24 * 60 * MIN] } });
    expect([weekly.next(true), ...run(weekly.next, 3)]).toEqual(mins([5, 60, 60, 60]));
    const hourly = one([], { gaps: { 'o/a': [2 * 60 * MIN, 2 * 60 * MIN, 2 * 60 * MIN] } });
    expect([hourly.next(true), ...run(hourly.next, 6)]).toEqual(mins([5, 30, 30, 30, 30, 30, 45]));
    // Fewer than 3 gaps: the plain ladder.
    const fresh = one([], { gaps: { 'o/a': [7 * 24 * 60 * MIN] } });
    expect([fresh.next(true), fresh.next()]).toEqual(mins([5, 15]));
  });

  // @req FR:reactor/github-connection/poll.due.quiet
  // @req FR:reactor/github-connection/poll.due.quiet.keep
  it('learns the median gap between changes and keeps it in what the host saves', () => {
    const p = new Poller();
    for (const h of [0, 2, 5, 7]) p.noteChange('O/A', T0 + h * 60 * MIN);
    expect(p.quietGap('o/a')).toBe(2 * 60 * MIN);
    expect(new Poller({}, Date.now, p.saved()).quietGap('o/a')).toBe(2 * 60 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.active
  it('keeps a repo with an agent session on the start rung', () => {
    const { poll, next } = one([], { gaps: { 'o/a': [7 * 24 * 60 * MIN, 7 * 24 * 60 * MIN, 7 * 24 * 60 * MIN] } });
    run(next, 10);
    poll.setActive(['O/A']);
    expect(run(next, 3)).toEqual(mins([5, 5, 5]));
    poll.setActive([]);
    expect(next()).toBe(60 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.ci
  // @req FR:reactor/github-connection/poll.due.active
  it('checks a repo with running CI at the expected finish of its earliest check, learned per repo, and by 5 minutes at most', () => {
    expect(one([{ name: 'build', state: 'pending', startedAt: new Date(T0 - 2 * MIN).toISOString() }, { name: 'e2e', state: 'pending', startedAt: new Date(T0).toISOString() }], { durations: { 'o/a\nbuild': [6 * MIN], 'o/a\ne2e': [20 * MIN] } }).next()).toBe(4 * MIN);
    expect(one([{ name: 'e2e', state: 'pending', startedAt: new Date(T0).toISOString() }], { durations: { 'o/a\ne2e': [20 * MIN] } }).next()).toBe(5 * MIN);
  });

  // @req FR:reactor/github-connection/poll.due.ci
  it('uses 10 minutes for a check with no learned time, and never goes under the fast floor', () => {
    expect(one([{ name: 'x', state: 'pending', startedAt: new Date(T0 - 7 * MIN).toISOString() }]).next()).toBe(3 * MIN);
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
  it('moves each next check by up to 10% at random, never past the max', () => {
    const at = (r: number, max = false) => { const c = clock(); const p = new Poller(max ? { idleMs: 60 * MIN } : {}, c.now, {}, () => r); p.setRepos(['o/a'], c.now()); p.schedule('o/a', c.now(), true); return p.nextAt('o/a')! - c.now(); };
    expect(at(0)).toBe(Math.round(0.9 * 5 * MIN));
    expect(at(1)).toBe(Math.round(1.1 * 5 * MIN));
    expect(at(0.5)).toBe(5 * MIN);
    expect(at(1, true)).toBe(60 * MIN);
  });

  // @req FR:reactor/github-connection/poll.catchup
  // @req FR:reactor/github-connection/poll.catchup.focus
  it('makes repos not checked for 5 minutes due at once on a wake or focus', () => {
    const c = clock();
    const week = 7 * 24 * 60 * MIN;
    const p = new Poller({}, c.now, { gaps: { 'o/old': [week, week, week], 'o/new': [week, week, week] } }, () => 0.5);
    p.setRepos(['o/old', 'o/new'], c.now());
    for (const r of ['o/old', 'o/new']) p.schedule(r, c.now(), true);
    c.advance(5 * MIN);
    for (const r of ['o/old', 'o/new']) p.schedule(r, c.now(), false);
    c.advance(3 * MIN);
    p.schedule('o/new', c.now(), false);
    c.advance(4 * MIN);
    expect(p.due(c.now(), false)).toEqual([]);
    expect(p.catchUp(c.now())).toBe(1);
    expect(p.due(c.now(), false)).toEqual(['o/old']);
  });

  // @req FR:reactor/github-connection/poll.view
  it('gives each repo its last and next check and the budget', () => {
    const c = clock();
    const poll = new Poller({}, c.now, {}, () => 0.5);
    poll.setRepos(['o/a'], c.now());
    poll.schedule('o/a', c.now(), false);
    poll.budget.core = { remaining: 4000, limit: 5000, resetAt: 'x' };
    expect(poll.view()).toEqual({ repos: [{ repo: 'o/a', checkedAt: new Date(c.now()).toISOString(), nextAt: new Date(c.now() + 15 * MIN).toISOString(), running: 0 }], budget: { core: { remaining: 4000, limit: 5000, resetAt: 'x' } } });
  });
});

describe('a start and a cold read', () => {
  const rig = (repos: Record<string, FakePr[]>, opts = {}) => {
    const gh = fakeGitHub(repos);
    const c = clock();
    const make = (saved?: unknown) => {
      const poll = new Poller({ ...opts }, c.now, {}, () => 0.5);
      if (saved) poll.restore(saved, c.now());
      const stats: ReadStats = { requests: 0, notModified: 0 };
      const client = new GitHub('t', gh.fetch, 0, new Map(), 0, stats, poll.budget);
      return { poll, read: (force = false) => readFactsPolled(client, poll, { user: 'me', owners: ['o'], keep: () => true, force }) };
    };
    return { gh, c, make };
  };

  // @req FR:reactor/github-connection/poll.view.first
  it('reads the repos of the PRs in view before the others', async () => {
    const { gh, make } = rig({ 'o/a': prs(2), 'o/b': prs(2), 'o/c': prs(2) }, { massMin: 99, groupSize: 1 });
    const order: string[] = [];
    const spy: typeof gh.fetch = async (u, init) => {
      for (const m of String((JSON.parse(String(init?.body ?? '{}')) as { query?: string }).query ?? '').matchAll(/repository\(owner: "o", name: "(\w)"\) \{ pullRequests/g)) order.push(m[1]!);
      return gh.fetch(u, init);
    };
    const m = make();
    const client = new GitHub('t', spy, 0, new Map(), 0, { requests: 0, notModified: 0 }, m.poll.budget);
    await readFactsPolled(client, m.poll, { user: 'me', owners: ['o'], keep: () => true, view: ['o/c#1'] });
    expect(order[0]).toBe('c');
    expect(order.slice(1).sort()).toEqual(['a', 'b']);
  });

  // @req FR:reactor/github-connection/poll.view.milestone
  it('searches each owner for a selected milestone, adds the repos found, and drops no known repo', async () => {
    const all: Record<string, FakePr[]> = { 'o/a': prs(1), 'o/b': prs(1) };
    const { gh, make } = rig(all, { massMin: 99 });
    const m = make();
    await m.read(true);
    all['o/c'] = prs(1);
    const asked: string[] = [];
    const spy: typeof gh.fetch = async (u, init) => {
      const q = (JSON.parse(String(init?.body ?? '{}')) as { variables?: { q?: string } }).variables?.q;
      if (q) asked.push(q);
      return gh.fetch(u, init);
    };
    const client = new GitHub('t', spy, 0, new Map(), 0, { requests: 0, notModified: 0 }, m.poll.budget);
    const out = await readFactsPolled(client, m.poll, { user: 'me', owners: ['o', 'p'], keep: () => true, force: true, view: ['o/a#1'], milestones: ['v1 "final"'] });
    expect(asked).toEqual(['is:pr is:open user:o milestone:"v1 final" archived:false', 'is:pr is:open user:p milestone:"v1 final" archived:false']);
    expect([...new Set(out.map((f) => f.repo))].sort()).toEqual(['o/a', 'o/b', 'o/c']);
  });

  // @req FR:reactor/github-connection/poll.view.milestone
  it('makes no milestone search while the quota is held', async () => {
    const { gh, c, make } = rig({ 'o/a': prs(1) });
    const m = make();
    await m.read(true);
    m.poll.budget.graphql = { remaining: 1, limit: 5000, resetAt: new Date(c.now() + 3_600_000).toISOString() };
    const before = m.poll.discoveredAt;
    const asked: string[] = [];
    const client = new GitHub('t', async (u, init) => { if (String(init?.body ?? '').includes('milestone:')) asked.push('x'); return gh.fetch(u, init); }, 0, new Map(), 0, { requests: 0, notModified: 0 }, m.poll.budget);
    await readFactsPolled(client, m.poll, { user: 'me', owners: ['o'], keep: () => true, force: true, view: ['o/a#1'], milestones: ['v1'] });
    expect(asked).toEqual([]);
    expect(m.poll.discoveredAt).toBe(before);
  });

  // @req FR:reactor/github-connection/read.progress.prs
  it('reports the PRs read so far of the PRs to read, and ends on all of them', async () => {
    const { gh, make } = rig({ 'o/a': prs(45), 'o/b': prs(10) }, { massMin: 99, fullPerRead: 100 });
    const m = make();
    const steps: { step: string; n?: number; of: number }[] = [];
    const client = new GitHub('t', gh.fetch, 0, new Map(), 0, { requests: 0, notModified: 0 }, m.poll.budget);
    await readFactsPolled(client, m.poll, { user: 'me', owners: ['o'], keep: () => true, onStep: (s) => { if (s.step === 'detail') steps.push(s); } });
    expect(steps[0]).toMatchObject({ n: 0, of: 55 });
    const ns = steps.map((s) => s.n ?? 0);
    expect(ns).toEqual([...ns].sort((a, b) => a - b));
    expect(steps.at(-1)).toMatchObject({ n: 55, of: 55 });
    expect(steps.length).toBeGreaterThan(2);
  });

  // @req FR:reactor/github-connection/poll.pace
  it('reads at most the cap in full a pass, shows the rest light, and finishes on the next passes', async () => {
    const { gh, c, make } = rig({ 'o/a': prs(100) }, { fullPerRead: 40, paceMs: 15_000 });
    const a = make();
    expect(await a.read()).toHaveLength(100);
    expect(gh.log.filter((l) => l.startsWith('hydrate'))).toEqual(['hydrate 20', 'hydrate 20']);
    expect(a.poll.nextAt('o/a')! - c.now()).toBeLessThanOrEqual(15_000);
    c.advance(15_000);
    await a.read();
    expect(count(gh.log, 'hydrate')).toBe(4);
    c.advance(15_000);
    const done = await a.read();
    expect(count(gh.log, 'hydrate')).toBe(5);
    expect(done.some((f) => f.unread)).toBe(false);
  });

  // @req FR:reactor/github-connection/poll.pace
  it('reads no PR in full while the quota is under the reserve, and resumes after the reset', async () => {
    const { gh, c, make } = rig({ 'o/a': prs(30) }, { fullPerRead: 40 });
    const a = make();
    a.poll.budget.graphql = { remaining: 10, limit: 5000, resetAt: new Date(c.now() + 10 * MIN).toISOString() };
    await a.read(true);
    expect(count(gh.log, 'hydrate')).toBe(0);
    c.advance(11 * MIN);
    delete a.poll.budget.graphql;
    await a.read(true);
    expect(count(gh.log, 'hydrate')).toBeGreaterThan(0);
  });

  // @req FR:reactor/github-connection/poll.start.state
  it('a relaunch with the saved state reads no search, no PR in full, and nothing before a repo is due', async () => {
    const { gh, c, make } = rig({ 'o/a': prs(30), 'o/b': prs(30) }, { fullPerRead: 1000 });
    const first = make();
    await first.read(true);
    const cold = gh.log.length;
    // 60 PRs: 3 searches, the summaries, 3 full reads, and 3 CI requests of 20; never a REST read of CI for each PR. @req FR:reactor/github-connection/read.ci.batch
    expect(cold).toBeLessThan(25);
    expect(count(gh.log, 'check-runs')).toBe(0);
    let state = JSON.parse(JSON.stringify(first.poll.state()));
    // Five quick relaunches, half a minute apart: none reads anything.
    for (let i = 0; i < 5; i++) {
      c.advance(MIN / 2);
      const next = make(state);
      const facts = await next.read();
      expect(facts).toHaveLength(60);
      state = JSON.parse(JSON.stringify(next.poll.state()));
    }
    expect(gh.log.length).toBe(cold);
  });

  // @req FR:reactor/github-connection/poll.start.state
  it('a relaunch after the repos are due checks them with no full read, spread over the start spread', async () => {
    const repos = Object.fromEntries(['a', 'b', 'c', 'd'].map((r) => [`o/${r}`, prs(5)]));
    const { gh, c, make } = rig(repos, { startSpreadMs: 60_000, fullPerRead: 1000 });
    const first = make();
    await first.read(true);
    const state = JSON.parse(JSON.stringify(first.poll.state()));
    c.advance(2 * 60 * MIN);
    const next = make(state);
    const at = ['o/a', 'o/b', 'o/c', 'o/d'].map((r) => next.poll.nextAt(r)! - c.now()).sort((x, y) => x - y);
    expect(at).toEqual([0, 15_000, 30_000, 45_000]);
    gh.log.length = 0;
    await next.read();
    expect(count(gh.log, 'hydrate')).toBe(0);
  });

  // @req FR:reactor/github-connection/poll.start.budget
  it('a quota that is still low at start holds the reads, and one that has reset does not', () => {
    const { c, make } = rig({ 'o/a': prs(1) });
    const a = make();
    a.poll.setRepos(['o/a'], c.now());
    a.poll.budget.core = { remaining: 5, limit: 5000, resetAt: new Date(c.now() + 20 * MIN).toISOString() };
    const state = JSON.parse(JSON.stringify(a.poll.state()));
    c.advance(5 * MIN);
    const held = make(state);
    expect(held.poll.heldUntil(c.now())).toBeGreaterThan(c.now());
    expect(held.poll.due(c.now(), false)).toEqual([]);
    c.advance(30 * MIN);
    expect(make(state).poll.heldUntil(c.now())).toBeUndefined();
  });
});
