/**
 * Which Catalyst each repo runs, and whether Reactor has a newer release. Reads only: no token or file body leaves this module.
 */
import { RELEASE_FEED } from '../../electron/update';
import type { Fetch } from '@xerilium/catalyst-queue/github';
import { tokenSource } from './token';
import { cleanVersion, compareVersions, installedVersion, type VersionFiles } from '@xerilium/catalyst-queue/versions';
import { ActionError } from './actions';
import { githubMeter } from './github-meter';
import { BRANCH, TITLE, upgradeBranch, upgradeTitle } from './install';
import { TTL_MS } from './limits';

export interface CatalystView {
  /** The version repos are compared to: the npm `latest`, which an upgrade can install. Empty when none is found, so no repo is flagged. @req FR:reactor/app/host.catalyst.latest */
  current: string;
  /** Each asked repo: whether it is a Catalyst repo, the version it has installed when a file names it, and, for another repo, its install state. */
  repos: Record<string, RepoCatalyst>;
  /** The newest release, only when it is newer than `current`. */
  reactor?: { latest: string; url: string };
}
/** The package manager an install should use, and where it came from. @req FR:reactor/app/host.install.pm */
/** An install PR of a repo and its state. @req FR:reactor/app/host.catalyst.install */
export interface InstallPr { number: number; url: string; state: 'open' | 'merged' | 'closed'; /** True when the PR has the Autopilot label; left out when the answer had no labels. @req FR:reactor/app/host.upgrade.autopilot */ autopilot?: boolean }
/** What Reactor knows of Catalyst in one repo. */
export interface RepoCatalyst {
  catalyst: boolean;
  version?: string;
  /** The install branch, while it is on GitHub. @req FR:reactor/app/host.catalyst.install */
  installBranch?: string;
  /** The newest install PR, an open one first. @req FR:reactor/app/host.catalyst.install */
  installPr?: InstallPr;
  /** The install state was not read, because the GraphQL quota is low. @req FR:reactor/app/host.catalyst.install.budget */
  installUnknown?: boolean;
  /** The upgrade branch to `current`, while it is on GitHub. @req FR:reactor/app/host.catalyst.upgrade */
  upgradeBranch?: string;
  /** The newest upgrade PR to `current`, an open one first. @req FR:reactor/app/host.catalyst.upgrade */
  upgradePr?: InstallPr;
  /** The upgrade state was not read, because the GraphQL quota is low. @req FR:reactor/app/host.catalyst.upgrade */
  upgradeUnknown?: boolean;
}
export interface PmView { pm: 'npm' | 'pnpm' | 'yarn' | 'bun'; from: 'repo' | 'owner' | 'default' }
/** What the host knows of the upgrade branch of a repo. @req FR:reactor/app/host.upgrade.check */
export interface UpgradeCheck { branch: string; pr?: { number: number; url: string; autopilot: boolean }; targetsLatest: boolean; version: string }
export interface CatalystApi {
  /** Whether the upgrade branch of a repo moves Catalyst to the latest release, read through the GitHub API with no clone. @req FR:reactor/app/host.upgrade.check */
  upgradeCheck?(repo: string): Promise<UpgradeCheck>;
  get(repos: string[]): Promise<CatalystView>;
  /** Drops the kept answer of a repo and reads it again. @req FR:reactor/app/host.catalyst.refresh */
  refresh?(repo: string): Promise<RepoCatalyst>;
  /** The package manager of a repo, else the one its owner uses most, else npm. */
  pm?(repo: string): Promise<PmView>;
}

const API = 'https://api.github.com';
const NPM = 'https://registry.npmjs.org/@xerilium%2fcatalyst/latest';
const AT_ONCE = 4;
const MAX_REPOS = 200;
/** How many of the owner's recently pushed repos the package manager count reads. */
const SAMPLE = 10;
/** Lock file names, in the order a repo with two of them is read. */
const LOCKS: [string, PmView['pm']][] = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']];
const REPO = /^[\w.-]+\/[\w.-]+$/;
/** True when `version` is below `target`; a `-dev` version compares by its base. */
const behind = (version: string, target: string): boolean => { const v = cleanVersion(version)?.replace(/-.*$/, ''); return !!v && compareVersions(v, target) < 0; };
/** The part of the quota kept back, as the poll keeps it. @req FR:reactor/app/host.catalyst.install.budget */
const RESERVE = 0.1;
/** A PR title that starts with `title`, with any words after it, as an older Reactor wrote. */
const startsTitle = (t: string | undefined, title: string): boolean => (t ?? '').trim().toLowerCase().startsWith(title.toLowerCase());
/** The install branch, the PRs from it, and PRs with the install title, in one read. @req FR:reactor/app/host.catalyst.install */
const INSTALL_QUERY = `query($owner: String!, $name: String!, $ref: String!, $branch: String!, $q: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) { name }
    pullRequests(headRefName: $branch, first: 5, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number url state title labels(first: 20) { nodes { name } } } }
  }
  search(query: $q, type: ISSUE, first: 5) { nodes { ... on PullRequest { number url state title labels(first: 20) { nodes { name } } } } }
}`;
/** The repository whose releases carry Reactor. */
export const RELEASES = 'Xerilium/catalyst';

/**
 * @req FR:reactor/app/host.catalyst
 * @req FR:reactor/app/host.catalyst.version
 * @req FR:reactor/app/host.catalyst.latest
 * @req FR:reactor/app/host.catalyst.cache
 * @req FR:reactor/app/host.catalyst.private
 * @req FR:reactor/app/install.update.check
 * @req FR:reactor/app/host.install.pm
 */
export function createCatalyst({ env, current, fetch: fetchFn, now = Date.now, token: tokenFn = () => tokenSource(env).get(), held = () => false, autopilotLabel = () => 'Autopilot', feed = RELEASE_FEED }: { env: NodeJS.ProcessEnv; current: string; fetch?: Fetch; now?: () => number; /** The sign-in token; rejects when there is none. */ token?: () => Promise<string>; /** Whether the poll holds reads for a low quota. @req FR:reactor/app/host.catalyst.install.budget */ held?: () => boolean; /** The Autopilot label of the policy. */ autopilotLabel?: () => string; /** Whether Reactor has a release feed of its own. @req FR:reactor/app/install.update.feed */ feed?: boolean }): CatalystApi {
  const f: Fetch = fetchFn ?? (githubMeter(env).wrap((url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init)) as never);
  const cache = new Map<string, { at: number; v: RepoCatalyst }>();
  /** The GraphQL quota from the last answer. */
  let quota: { remaining: number; limit: number; resetAt: number } | undefined;
  const low = () => held() || (!!quota && quota.resetAt > now() && quota.remaining < quota.limit * RESERVE);
  /**
   * A branch and the newest PR from it or with its title, an open one first, in one GraphQL read. Undefined when the read fails.
   * @req FR:reactor/app/host.catalyst.install
   * @req FR:reactor/app/host.catalyst.upgrade
   */
  const stateOf = async (token: string, repo: string, branch: string, title: string): Promise<{ branch?: string; pr?: InstallPr } | undefined> => {
    const [owner, name] = repo.split('/') as [string, string];
    const r = await f(`${API}/graphql`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'catalyst-reactor' }, body: JSON.stringify({ query: INSTALL_QUERY, variables: { owner, name, ref: `refs/heads/${branch}`, branch, q: `repo:${repo} is:pr in:title "${title}"` } }) });
    const h = (k: string) => Number(r.headers?.get(k) ?? NaN);
    if (Number.isFinite(h('x-ratelimit-remaining')) && h('x-ratelimit-limit') > 0) quota = { remaining: h('x-ratelimit-remaining'), limit: h('x-ratelimit-limit'), resetAt: h('x-ratelimit-reset') * 1000 };
    if (!r.ok) return undefined;
    type Node = { number?: number; url?: string; state?: string; title?: string; labels?: { nodes?: { name?: string }[] } };
    const j = (await r.json()) as { data?: { repository?: { ref?: { name?: string } | null; pullRequests?: { nodes?: Node[] } } | null; search?: { nodes?: Node[] } } };
    const repoData = j.data?.repository;
    if (!repoData) return undefined;
    const prs = [...(repoData.pullRequests?.nodes ?? []), ...(j.data?.search?.nodes ?? []).filter((n) => startsTitle(n.title, title))]
      .filter((n): n is Required<Pick<Node, 'number' | 'url' | 'state'>> & Node => typeof n.number === 'number' && typeof n.url === 'string' && typeof n.state === 'string');
    // The list keeps the newest first, so the first open one, else the first one, wins.
    const pr = prs.find((p) => p.state === 'OPEN') ?? prs[0];
    return {
      ...(repoData.ref?.name ? { branch } : {}),
      ...(pr ? { pr: { number: pr.number, url: pr.url, state: pr.state.toLowerCase() as InstallPr['state'], ...(pr.labels?.nodes ? { autopilot: pr.labels.nodes.some((l) => (l.name ?? '').toLowerCase() === autopilotLabel().toLowerCase()) } : {}) } } : {}),
    };
  };
  let latest: { at: number; v: { version: string; url: string } | undefined } | undefined;
  let published: { at: number; v: string | undefined } | undefined;

  /** One GET with the owner's token; the body of a hit, or undefined for a 404. A refusal throws. */
  const get = async (token: string, path: string): Promise<unknown | undefined> => {
    const r = await f(`${API}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-reactor', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    return r.json();
  };
  const text = async (token: string, repo: string, path: string, ref?: string): Promise<string | undefined> => {
    const j = (await get(token, `/repos/${repo}/contents/${path}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`)) as { content?: string } | undefined;
    return j?.content ? Buffer.from(j.content, 'base64').toString('utf8') : undefined;
  };
  /** One repo; `target` is the version repos compare to, for the upgrade state. */
  const read = async (token: string, repo: string, target?: string): Promise<RepoCatalyst> => {
    const hit = cache.get(repo.toLowerCase());
    if (hit && now() - hit.at < TTL_MS) return hit.v;
    const catalyst = (await get(token, `/repos/${repo}/contents/.xe/config/catalyst.json`)) !== undefined;
    let v: RepoCatalyst = { catalyst };
    // Another repo answers its install state, so the page never offers an install that fails. @req FR:reactor/app/host.catalyst.install @req FR:reactor/app/host.catalyst.install.budget
    if (!catalyst) {
      const install = low() ? undefined : await stateOf(token, repo, BRANCH, TITLE).catch(() => undefined);
      v = install ? { catalyst, ...(install.branch ? { installBranch: install.branch } : {}), ...(install.pr ? { installPr: install.pr } : {}) } : { catalyst, installUnknown: true };
    }
    if (catalyst) {
      const files: VersionFiles = {};
      files.packageJson = await text(token, repo, 'package.json');
      // A lock file is read only when package.json names the package.
      if (files.packageJson?.includes('@xerilium/catalyst')) {
        files.packageLock = await text(token, repo, 'package-lock.json');
        if (!files.packageLock) files.pnpmLock = await text(token, repo, 'pnpm-lock.yaml');
      }
      const version = installedVersion(files)?.version;
      v = { catalyst, ...(version ? { version } : {}) };
      // An out-of-date repo answers its upgrade state, so the page never offers an upgrade that fails; a repo at the version needs no read. @req FR:reactor/app/host.catalyst.upgrade
      if (version && target && behind(version, target)) {
        const up = low() ? undefined : await stateOf(token, repo, upgradeBranch(target), upgradeTitle(target)).catch(() => undefined);
        v = up ? { ...v, ...(up.branch ? { upgradeBranch: up.branch } : {}), ...(up.pr ? { upgradePr: up.pr } : {}) } : { ...v, upgradeUnknown: true };
      }
    }
    // An unknown state is read again on the next ask.
    if (!v.installUnknown && !v.upgradeUnknown) cache.set(repo.toLowerCase(), { at: now(), v });
    return v;
  };
  /** The latest GitHub release, for the update offer of Reactor itself. @req FR:reactor/app/install.update.check */
  const release = async (token: string) => {
    if (latest && now() - latest.at < TTL_MS) return latest.v;
    let v: { version: string; url: string } | undefined;
    try {
      const j = (await get(token, `/repos/${RELEASES}/releases/latest`)) as { tag_name?: string; html_url?: string } | undefined;
      const version = j?.tag_name ? cleanVersion(j.tag_name) : undefined;
      if (version && j?.html_url) v = { version, url: j.html_url };
    } catch { /* no release answer: offer no update */ }
    latest = { at: now(), v };
    return v;
  };
  /**
   * The npm `latest` of the package. A GitHub release can come before its npm publish, and an upgrade installs from npm, so repos compare to this.
   * @req FR:reactor/app/host.catalyst.latest
   */
  const npmLatest = async () => {
    if (published && now() - published.at < TTL_MS) return published.v;
    let v: string | undefined;
    try {
      const r = await f(NPM, { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': 'catalyst-reactor' } });
      v = r.ok ? cleanVersion(String((await r.json() as { version?: unknown }).version ?? '')) : undefined;
    } catch { /* no registry answer: compare to nothing */ }
    published = { at: now(), v };
    return v;
  };
  const signIn = async () => { try { return await tokenFn(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); } };
  const pms = new Map<string, { at: number; v: PmView['pm'] | undefined }>();
  /** The lock file of a repo from the names of its top folder only; no file body is read. */
  const lockOf = async (token: string, repo: string): Promise<PmView['pm'] | undefined> => {
    const hit = pms.get(repo.toLowerCase());
    if (hit && now() - hit.at < TTL_MS) return hit.v;
    let v: PmView['pm'] | undefined;
    try {
      const list = (await get(token, `/repos/${repo}/contents/`)) as { name?: string }[] | undefined;
      const names = new Set((Array.isArray(list) ? list : []).map((x) => x.name ?? ''));
      v = LOCKS.find(([f]) => names.has(f))?.[1];
    } catch { /* unknown: counts for none */ }
    pms.set(repo.toLowerCase(), { at: now(), v });
    return v;
  };
  const owners = new Map<string, { at: number; v: PmView['pm'] | undefined }>();
  /** The package manager most used across the owner's recently pushed repos; a tie goes to npm. */
  const ownerPm = async (token: string, owner: string): Promise<PmView['pm'] | undefined> => {
    const hit = owners.get(owner.toLowerCase());
    if (hit && now() - hit.at < TTL_MS) return hit.v;
    let repos: { full_name?: string }[] = [];
    try { repos = ((await get(token, `/orgs/${owner}/repos?sort=pushed&per_page=${SAMPLE}`)) ?? (await get(token, `/users/${owner}/repos?sort=pushed&per_page=${SAMPLE}`)) ?? []) as { full_name?: string }[]; } catch { repos = []; }
    const names = (Array.isArray(repos) ? repos : []).map((r) => r.full_name ?? '').filter((r) => REPO.test(r)).slice(0, SAMPLE);
    const count = new Map<PmView['pm'], number>();
    let next = 0;
    const worker = async () => { while (next < names.length) { const p = await lockOf(token, names[next++]!); if (p) count.set(p, (count.get(p) ?? 0) + 1); } };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, worker));
    const v = [...count.entries()].sort((a, b) => b[1] - a[1] || (a[0] === 'npm' ? -1 : b[0] === 'npm' ? 1 : 0))[0]?.[0];
    owners.set(owner.toLowerCase(), { at: now(), v });
    return v;
  };
  return {
    /** @req FR:reactor/app/host.upgrade.check */
    async upgradeCheck(repo) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      const token = await signIn();
      const version = await npmLatest();
      if (!version) throw new ActionError(502, 'Reactor could not read the latest Catalyst release.');
      const branch = upgradeBranch(version);
      const state = await stateOf(token, repo, branch, upgradeTitle(version)).catch(() => undefined);
      if (!state) throw new ActionError(502, `GitHub did not answer for ${repo}.`);
      // The branch moves Catalyst to the latest release when the package of its own files names that version.
      let targetsLatest = false;
      if (state.branch) {
        const files: VersionFiles = { packageJson: await text(token, repo, 'package.json', branch) };
        files.packageLock = await text(token, repo, 'package-lock.json', branch);
        if (!files.packageLock) files.pnpmLock = await text(token, repo, 'pnpm-lock.yaml', branch);
        const at = installedVersion(files)?.version;
        targetsLatest = !!at && compareVersions(at, version) >= 0;
      }
      const open = state.pr?.state === 'open' ? state.pr : undefined;
      let autopilot = false;
      if (open) {
        const labels = ((await get(token, `/repos/${repo}/issues/${open.number}/labels?per_page=100`).catch(() => undefined)) ?? []) as { name?: string }[];
        autopilot = labels.some((l) => (l.name ?? '').toLowerCase() === autopilotLabel().toLowerCase());
      }
      return { branch, ...(open ? { pr: { number: open.number, url: open.url, autopilot } } : {}), targetsLatest, version };
    },
    async pm(repo) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      const token = await signIn();
      const own = await lockOf(token, repo);
      if (own) return { pm: own, from: 'repo' };
      const most = await ownerPm(token, repo.split('/')[0]!);
      return most ? { pm: most, from: 'owner' } : { pm: 'npm', from: 'default' };
    },
    /** @req FR:reactor/app/host.catalyst.refresh */
    async refresh(repo) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      const token = await signIn();
      cache.delete(repo.toLowerCase());
      return read(token, repo, await npmLatest());
    },
    async get(repos) {
      const token = await signIn();
      const names = [...new Set(repos.filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)))].slice(0, MAX_REPOS);
      const out: CatalystView['repos'] = {};
      const [reactor, pkg] = await Promise.all([feed ? release(token) : undefined, npmLatest()]);
      // Reactor's own version is ignored when it is a -dev build: nothing is flagged toward a release it is still building.
      const own = /-dev\b/.test(current) ? undefined : current;
      const target = pkg ?? own;
      let next = 0;
      // A failed repo is left out; the rest still answer.
      const worker = async () => { while (next < names.length) { const r = names[next++]!; try { out[r] = await read(token, r, target); } catch { /* left out */ } } };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, worker));
      const newer = reactor && own && compareVersions(reactor.version, own) > 0 ? { latest: reactor.version, url: reactor.url } : undefined;
      return { current: pkg ?? own ?? '', repos: out, ...(newer ? { reactor: newer } : {}) };
    },
  };
}
