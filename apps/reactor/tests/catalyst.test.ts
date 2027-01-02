import { describe, expect, it } from 'vitest';
import type { Fetch } from '@xerilium/catalyst-queue/github';
import { createCatalyst } from '../src/host/catalyst';

const b64 = (s: string) => ({ content: Buffer.from(s).toString('base64') });
const pkg = (r: string) => JSON.stringify({ devDependencies: { '@xerilium/catalyst': r } });
const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/@xerilium/catalyst': { version: v } } });

function fake(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; body?: string }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ method: init.method, url, ...(init.body ? { body: init.body } : {}) });
    const hit = routes[url.replace('https://api.github.com', '')];
    return { ok: hit !== undefined, status: hit === undefined ? 404 : 200, json: async () => hit };
  };
  return { f, calls };
}

type Pr = { number: number; url: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; title: string };
/** A GitHub that answers the Catalyst config of o/x by `catalyst`, and the one GraphQL read of its install state. */
function github(o: { catalyst?: boolean; /** The installed version of a Catalyst repo. */ version?: string; branch?: boolean; fromBranch?: Pr[]; byTitle?: Pr[]; remaining?: number }) {
  const calls: { method: string; url: string; body?: string }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ method: init.method, url, ...(init.body ? { body: init.body } : {}) });
    const headers = { get: (k: string) => ({ 'x-ratelimit-remaining': String(o.remaining ?? 4000), 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': String(9e9) } as Record<string, string>)[k] ?? null };
    if (url.endsWith('/contents/package.json') && o.version) return { ok: true, status: 200, json: async () => b64(pkg(`^${o.version}`)) };
    if (url.endsWith('/contents/package-lock.json') && o.version) return { ok: true, status: 200, json: async () => b64(lock(o.version!)) };
    if (url.endsWith('/graphql')) return { ok: true, status: 200, headers, json: async () => ({ data: { repository: { ref: o.branch ? { name: (JSON.parse(init.body!) as { variables: { branch: string } }).variables.branch } : null, pullRequests: { nodes: o.fromBranch ?? [] } }, search: { nodes: o.byTitle ?? [] } } }) };
    if (url.endsWith('/contents/.xe/config/catalyst.json') && o.catalyst) return { ok: true, status: 200, json: async () => b64('{}') };
    return { ok: false, status: 404, json: async () => undefined };
  };
  return { f, calls, gql: () => calls.filter((c) => c.url.endsWith('/graphql')) };
}
const pr = (number: number, state: Pr['state'], title = 'feat(init): Install Catalyst'): Pr => ({ number, url: `https://github.com/o/x/pull/${number}`, state, title });

describe('upgrade state of an out-of-date Catalyst repo', () => {
  const up = (n: number, state: Pr['state'], title = 'chore(catalyst): Upgrade Catalyst to v0.4.2'): Pr => pr(n, state, title);
  // @req FR:reactor/app/host.catalyst.upgrade
  it('answers the upgrade branch and an open upgrade PR to the current version, in one read', async () => {
    const g = github({ catalyst: true, version: '0.4.1', branch: true, fromBranch: [up(4, 'CLOSED'), up(6, 'OPEN')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: true, version: '0.4.1', upgradeBranch: 'chore/upgrade-catalyst-0.4.2', upgradePr: { number: 6, url: 'https://github.com/o/x/pull/6', state: 'open' } });
    expect(g.gql()).toHaveLength(1);
    expect((JSON.parse(g.gql()[0]!.body!) as { variables: Record<string, string> }).variables).toMatchObject({ ref: 'refs/heads/chore/upgrade-catalyst-0.4.2', q: expect.stringContaining('Upgrade Catalyst to v0.4.2') });
    // A PR with the upgrade title to another version does not count.
    const t = github({ catalyst: true, version: '0.4.1', byTitle: [up(7, 'OPEN', 'chore(catalyst): Upgrade Catalyst to v0.4.0')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: t.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: true, version: '0.4.1' });
  });
  // @req FR:reactor/app/host.catalyst.upgrade
  it('reads no upgrade state for a repo at the version, and says it is unknown while the quota is low', async () => {
    const at = github({ catalyst: true, version: '0.4.2', branch: true });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: at.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: true, version: '0.4.2' });
    const dev = github({ catalyst: true, version: '0.4.2-dev.3', branch: true });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: dev.f }).get(['o/x'])).repos['o/x']).not.toHaveProperty('upgradeBranch');
    expect(at.gql().length + dev.gql().length).toBe(0);
    const held = github({ catalyst: true, version: '0.4.1', branch: true });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: held.f, held: () => true }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: true, version: '0.4.1', upgradeUnknown: true });
    expect(held.gql()).toHaveLength(0);
  });
});

describe('install state of another repo', () => {
  // @req FR:reactor/app/host.catalyst.install
  it('answers no state when there is no install branch and no install PR', async () => {
    const g = github({});
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: false });
    expect(g.gql()).toHaveLength(1);
    const q = JSON.parse(g.gql()[0]!.body!) as { query: string; variables: Record<string, string> };
    expect(q.query).not.toMatch(/mutation/);
    expect(q.variables).toMatchObject({ owner: 'o', name: 'x', ref: 'refs/heads/feat/install-catalyst', branch: 'feat/install-catalyst' });
  });
  // @req FR:reactor/app/host.catalyst.install
  it('answers the branch alone when the branch is there with no PR', async () => {
    const g = github({ branch: true });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: false, installBranch: 'feat/install-catalyst' });
  });
  // @req FR:reactor/app/host.catalyst.install
  it('answers an open install PR first, from the branch or by its title', async () => {
    const g = github({ branch: true, fromBranch: [pr(3, 'CLOSED'), pr(5, 'OPEN')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: false, installBranch: 'feat/install-catalyst', installPr: { number: 5, url: 'https://github.com/o/x/pull/5', state: 'open' } });
    // A PR from another branch counts by its title; a PR with another title does not.
    const t = github({ byTitle: [pr(8, 'OPEN', 'fix: Other'), pr(9, 'OPEN', 'feat(init): Install Catalyst (retry)')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: t.f }).get(['o/x'])).repos['o/x']!.installPr).toMatchObject({ number: 9, state: 'open' });
  });
  // @req FR:reactor/app/host.catalyst.install
  it('answers a merged install PR with its state, and no branch once the branch is gone', async () => {
    const g = github({ fromBranch: [pr(5, 'MERGED')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: false, installPr: { number: 5, url: 'https://github.com/o/x/pull/5', state: 'merged' } });
  });
  // @req FR:reactor/app/host.catalyst.install
  it('reads no install state for a Catalyst repo', async () => {
    const g = github({ catalyst: true, branch: true, fromBranch: [pr(5, 'OPEN')] });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: true });
    expect(g.gql()).toHaveLength(0);
  });
  // @req FR:reactor/app/host.catalyst.install.budget
  it('reads no install state while the quota is low, and says it is unknown', async () => {
    const held = github({ branch: true });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: held.f, held: () => true }).get(['o/x'])).repos['o/x']).toEqual({ catalyst: false, installUnknown: true });
    expect(held.gql()).toHaveLength(0);
    // Its own read sees the quota fall under 10%, so the next repo waits.
    const g = github({ remaining: 100 });
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: g.f });
    await api.get(['o/x']);
    expect((await api.get(['o/y'])).repos['o/y']).toEqual({ catalyst: false, installUnknown: true });
    expect(g.gql()).toHaveLength(1);
  });
  // @req FR:reactor/app/host.catalyst.refresh
  it('reads a repo again on refresh, past the kept answer, with one GraphQL read', async () => {
    let merged = false;
    const calls: string[] = [];
    const f: Fetch = async (url, init) => {
      calls.push(url);
      if (url.endsWith('/graphql')) return { ok: true, status: 200, json: async () => ({ data: { repository: { ref: merged ? null : { name: 'feat/install-catalyst' }, pullRequests: { nodes: [pr(5, merged ? 'MERGED' : 'OPEN')] } }, search: { nodes: [] } } }) };
      if (url.endsWith('/contents/.xe/config/catalyst.json') && merged) return { ok: true, status: 200, json: async () => b64('{}') };
      return { ok: false, status: 404, json: async () => undefined };
    };
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: f });
    expect((await api.get(['o/x'])).repos['o/x']!.installPr!.state).toBe('open');
    merged = true;
    // The kept answer still says open; a refresh reads the repo, which now has Catalyst.
    expect((await api.get(['o/x'])).repos['o/x']!.installPr!.state).toBe('open');
    const n = calls.filter((u) => u.endsWith('/graphql')).length;
    expect(await api.refresh!('o/x')).toEqual({ catalyst: true });
    expect(calls.filter((u) => u.endsWith('/graphql')).length).toBe(n);
    await expect(api.refresh!('bad name')).rejects.toMatchObject({ status: 400 });
  });
});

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
    // No release answered, and Reactor's own -dev version is ignored.
    expect(v.current).toBe('');
    // No install state answered for o/c, so it is unknown.
    expect(v.repos).toEqual({ 'o/a': { catalyst: true, version: '0.4.1' }, 'o/b': { catalyst: true }, 'o/c': { catalyst: false, installUnknown: true } });
    expect(calls.every((c) => c.method === 'GET' || (c.url.endsWith('/graphql') && !/mutation/.test(c.body ?? '')))).toBe(true);
  });
  // @req FR:reactor/app/host.catalyst.cache
  it('keeps each answer for ten minutes', async () => {
    const { f, calls } = github({});
    let t = 0;
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: f, now: () => t });
    await api.get(['o/c']);
    const n = calls.length;
    t = 9 * 60_000; await api.get(['o/c']);
    expect(calls.length).toBe(n);
    t = 11 * 60_000; await api.get(['o/c']);
    expect(calls.length).toBeGreaterThan(n);
    // An unknown install state is not kept, so the next ask reads it again.
    const u = fake({});
    const once = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: u.f });
    await once.get(['o/c']);
    const m = u.calls.length;
    await once.get(['o/c']);
    expect(u.calls.filter((c) => c.url.endsWith('/graphql'))).toHaveLength(2);
    expect(u.calls.length).toBeGreaterThan(m);
  });
  // @req FR:reactor/app/install.update.check
  it('names a newer release, and nothing for the same or an older one', async () => {
    const newer = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.5.0', html_url: 'https://github.com/Xerilium/catalyst/releases/tag/v0.5.0' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: newer.f, feed: true }).get([])).reactor).toEqual({ latest: '0.5.0', url: 'https://github.com/Xerilium/catalyst/releases/tag/v0.5.0' });
    const same = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.4.2', html_url: 'https://x' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: same.f, feed: true }).get([])).reactor).toBeUndefined();
  });
  // @req FR:reactor/app/install.update.check
  // @req FR:reactor/app/install.update.feed
  it('offers no Reactor update while there is no release feed, and reads no release', async () => {
    const newer = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v9.0.0', html_url: 'https://x' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: newer.f }).get([])).reactor).toBeUndefined();
    expect(newer.calls.filter((c) => c.url.includes('/releases/'))).toHaveLength(0);
  });
  // @req FR:reactor/app/host.catalyst.latest
  it('compares repos to the npm latest, which an upgrade can install, not to a GitHub release the registry does not have yet', async () => {
    // The release v0.4.2 is out on GitHub, but npm still has 0.4.1: an upgrade to 0.4.2 would fail.
    const both = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.4.2', html_url: 'https://x' }, 'https://registry.npmjs.org/@xerilium%2fcatalyst/latest': { version: '0.4.1' } });
    const v = await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: both.f, feed: true }).get([]);
    expect(v.current).toBe('0.4.1');
    expect(v.reactor).toBeUndefined();
    // The update offer of Reactor itself still reads the GitHub release.
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.1', fetch: both.f, feed: true }).get([])).reactor).toEqual({ latest: '0.4.2', url: 'https://x' });
  });
  // @req FR:reactor/app/host.catalyst.latest
  it('flags nothing when the registry does not answer, and ignores a -dev Reactor', async () => {
    const rel = fake({ '/repos/Xerilium/catalyst/releases/latest': { tag_name: 'v0.5.0', html_url: 'https://x' } });
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.6.0-dev', fetch: rel.f }).get([])).current).toBe('');
    expect((await createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2-dev', fetch: fake({}).f }).get([])).current).toBe('');
  });
  // @req FR:reactor/app/host.install.pm
  it('finds the package manager of the repo, else the one most used by its owner, else npm, from file names only, and keeps it', async () => {
    const dir = (...n: string[]) => n.map((name) => ({ name, type: 'file' }));
    const { f, calls } = fake({
      '/repos/o/own/contents/': dir('README.md', 'yarn.lock', 'package.json'),
      '/repos/o/new/contents/': dir('README.md'),
      '/orgs/o/repos?sort=pushed&per_page=10': [{ full_name: 'o/a' }, { full_name: 'o/b' }, { full_name: 'o/c' }, { full_name: 'o/new' }],
      '/repos/o/a/contents/': dir('pnpm-lock.yaml'), '/repos/o/b/contents/': dir('pnpm-lock.yaml', 'package.json'), '/repos/o/c/contents/': dir('package-lock.json'),
      '/users/solo/repos?sort=pushed&per_page=10': [],
      '/repos/solo/x/contents/': dir('README.md'),
    });
    let t = 0;
    const api = createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '1.0.0', fetch: f, now: () => t });
    expect(await api.pm!('o/own')).toEqual({ pm: 'yarn', from: 'repo' });
    expect(await api.pm!('o/new')).toEqual({ pm: 'pnpm', from: 'owner' });
    expect(await api.pm!('solo/x')).toEqual({ pm: 'npm', from: 'default' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls.some((c) => /pnpm-lock|yarn\.lock|package-lock/.test(c.url))).toBe(false);
    const n = calls.length;
    t = 9 * 60_000; await api.pm!('o/new');
    expect(calls.length).toBe(n);
    await expect(api.pm!('not a repo')).rejects.toMatchObject({ status: 400 });
  });
  it('answers 401 with no sign-in', async () => {
    await expect(createCatalyst({ env: {}, current: '1.0.0', fetch: fake({}).f, token: async () => { throw new Error('No GitHub token.'); } }).get([])).rejects.toMatchObject({ status: 401 });
  });
});

describe('upgrade check of a repo', () => {
  /** A GitHub and npm that answer the upgrade branch of o/x to 0.4.2. */
  const world = (o: { branch: boolean; branchVersion?: string; pr?: { n: number; state: 'OPEN' | 'MERGED' }; labels?: string[] }) => {
    const urls: string[] = [];
    const f: Fetch = async (url, init) => {
      urls.push(url);
      const ok = (j: unknown) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => j });
      if (url.includes('registry.npmjs.org')) return ok({ version: '0.4.2' });
      if (url.endsWith('/graphql')) {
        const v = (JSON.parse(init.body!) as { variables: { branch: string } }).variables;
        return ok({ data: { repository: { ref: o.branch ? { name: v.branch } : null, pullRequests: { nodes: o.pr ? [{ number: o.pr.n, url: `https://github.com/o/x/pull/${o.pr.n}`, state: o.pr.state, title: 'chore(catalyst): Upgrade Catalyst to v0.4.2' }] : [] } }, search: { nodes: [] } } });
      }
      if (url.includes('/contents/package.json?ref=')) return ok(b64(pkg('^0.4.2')));
      if (url.includes('/contents/package-lock.json?ref=')) return ok(b64(lock(o.branchVersion ?? '0.4.2')));
      if (url.endsWith(`/issues/${o.pr?.n}/labels?per_page=100`)) return ok((o.labels ?? []).map((name) => ({ name })));
      return { ok: false, status: 404, json: async () => undefined };
    };
    return { f, urls };
  };
  const api = (w: ReturnType<typeof world>) => createCatalyst({ env: { GITHUB_TOKEN: 't' }, current: '0.4.2', fetch: w.f, autopilotLabel: () => 'Autopilot' });
  // @req FR:reactor/app/host.upgrade.check
  it('answers the branch, its open PR with the Autopilot label, and that the branch moves Catalyst to the latest release, with no clone', async () => {
    const w = world({ branch: true, pr: { n: 6, state: 'OPEN' }, labels: ['autopilot'] });
    expect(await api(w).upgradeCheck!('o/x')).toEqual({ branch: 'chore/upgrade-catalyst-0.4.2', pr: { number: 6, url: 'https://github.com/o/x/pull/6', autopilot: true }, targetsLatest: true, version: '0.4.2' });
    expect(w.urls.every((u) => u.startsWith('https://api.github.com') || u.includes('registry.npmjs.org'))).toBe(true);
  });
  // @req FR:reactor/app/host.upgrade.check
  it('says a branch with an older Catalyst, or no branch, does not target the latest, and a PR that is not open is not offered', async () => {
    expect(await api(world({ branch: true, branchVersion: '0.4.1' })).upgradeCheck!('o/x')).toMatchObject({ targetsLatest: false });
    const none = await api(world({ branch: false })).upgradeCheck!('o/x');
    expect(none).toEqual({ branch: 'chore/upgrade-catalyst-0.4.2', targetsLatest: false, version: '0.4.2' });
    expect(await api(world({ branch: true, pr: { n: 6, state: 'MERGED' } })).upgradeCheck!('o/x')).not.toHaveProperty('pr');
    await expect(api(world({ branch: false })).upgradeCheck!('bad')).rejects.toMatchObject({ status: 400 });
  });
});
