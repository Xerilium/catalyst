/**
 * Which Catalyst each repo runs, and whether Reactor has a newer release. Reads only: no token or file body leaves this module.
 */
import { getToken, type Fetch } from '@xerilium/catalyst-queue/github';
import { cleanVersion, compareVersions, installedVersion, type VersionFiles } from '@xerilium/catalyst-queue/versions';
import { ActionError } from './actions';

export interface CatalystView {
  /** The version repos are compared to: the npm `latest`, which an upgrade can install. Empty when none is found, so no repo is flagged. @req FR:reactor/app/host.catalyst.latest */
  current: string;
  /** Each asked repo: whether it is a Catalyst repo, and the version it has installed when a file names it. */
  repos: Record<string, { catalyst: boolean; version?: string }>;
  /** The newest release, only when it is newer than `current`. */
  reactor?: { latest: string; url: string };
}
/** The package manager an install should use, and where it came from. @req FR:reactor/app/host.install.pm */
export interface PmView { pm: 'npm' | 'pnpm' | 'yarn' | 'bun'; from: 'repo' | 'owner' | 'default' }
export interface CatalystApi {
  get(repos: string[]): Promise<CatalystView>;
  /** The package manager of a repo, else the one its owner uses most, else npm. */
  pm?(repo: string): Promise<PmView>;
}

const API = 'https://api.github.com';
const NPM = 'https://registry.npmjs.org/@xerilium%2fcatalyst/latest';
const TTL_MS = 10 * 60_000;
const AT_ONCE = 4;
const MAX_REPOS = 200;
/** How many of the owner's recently pushed repos the package manager count reads. */
const SAMPLE = 10;
/** Lock file names, in the order a repo with two of them is read. */
const LOCKS: [string, PmView['pm']][] = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']];
const REPO = /^[\w.-]+\/[\w.-]+$/;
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
export function createCatalyst({ env, current, fetch: fetchFn, now = Date.now, token: tokenFn = () => getToken(env) }: { env: NodeJS.ProcessEnv; current: string; fetch?: Fetch; now?: () => number; /** The sign-in token; rejects when there is none. */ token?: () => Promise<string> }): CatalystApi {
  const f: Fetch = fetchFn ?? ((url, init) => fetch(url, init) as never);
  const cache = new Map<string, { at: number; v: { catalyst: boolean; version?: string } }>();
  let latest: { at: number; v: { version: string; url: string } | undefined } | undefined;
  let published: { at: number; v: string | undefined } | undefined;

  /** One GET with the owner's token; the body of a hit, or undefined for a 404. A refusal throws. */
  const get = async (token: string, path: string): Promise<unknown | undefined> => {
    const r = await f(`${API}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-reactor', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    return r.json();
  };
  const text = async (token: string, repo: string, path: string): Promise<string | undefined> => {
    const j = (await get(token, `/repos/${repo}/contents/${path}`)) as { content?: string } | undefined;
    return j?.content ? Buffer.from(j.content, 'base64').toString('utf8') : undefined;
  };
  const read = async (token: string, repo: string): Promise<{ catalyst: boolean; version?: string }> => {
    const hit = cache.get(repo.toLowerCase());
    if (hit && now() - hit.at < TTL_MS) return hit.v;
    const catalyst = (await get(token, `/repos/${repo}/contents/.xe/config/catalyst.json`)) !== undefined;
    let v: { catalyst: boolean; version?: string } = { catalyst };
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
    }
    cache.set(repo.toLowerCase(), { at: now(), v });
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
    async pm(repo) {
      if (!REPO.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      const token = await signIn();
      const own = await lockOf(token, repo);
      if (own) return { pm: own, from: 'repo' };
      const most = await ownerPm(token, repo.split('/')[0]!);
      return most ? { pm: most, from: 'owner' } : { pm: 'npm', from: 'default' };
    },
    async get(repos) {
      const token = await signIn();
      const names = [...new Set(repos.filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r)))].slice(0, MAX_REPOS);
      const out: CatalystView['repos'] = {};
      let next = 0;
      // A failed repo is left out; the rest still answer.
      const worker = async () => { while (next < names.length) { const r = names[next++]!; try { out[r] = await read(token, r); } catch { /* left out */ } } };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, worker));
      const [reactor, pkg] = await Promise.all([release(token), npmLatest()]);
      // Reactor's own version is ignored when it is a -dev build: nothing is flagged toward a release it is still building.
      const own = /-dev\b/.test(current) ? undefined : current;
      const newer = reactor && own && compareVersions(reactor.version, own) > 0 ? { latest: reactor.version, url: reactor.url } : undefined;
      return { current: pkg ?? own ?? '', repos: out, ...(newer ? { reactor: newer } : {}) };
    },
  };
}
