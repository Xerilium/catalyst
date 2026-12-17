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
export interface CatalystApi { get(repos: string[]): Promise<CatalystView> }

const API = 'https://api.github.com';
const NPM = 'https://registry.npmjs.org/@xerilium%2fcatalyst/latest';
const TTL_MS = 10 * 60_000;
const AT_ONCE = 4;
const MAX_REPOS = 200;
/** The repository whose releases carry Reactor. */
export const RELEASES = 'Xerilium/catalyst';

/**
 * @req FR:reactor/app/host.catalyst
 * @req FR:reactor/app/host.catalyst.version
 * @req FR:reactor/app/host.catalyst.latest
 * @req FR:reactor/app/host.catalyst.cache
 * @req FR:reactor/app/host.catalyst.private
 * @req FR:reactor/app/install.update.check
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
  return {
    async get(repos) {
      let token: string;
      try { token = await tokenFn(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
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
