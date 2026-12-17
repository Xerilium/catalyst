/**
 * Installs Catalyst in a repo with a script and no AI: one branch, one commit, one pull request, through the GitHub API.
 */
import { getToken, type Fetch } from '@xerilium/catalyst-queue/github';
import { ActionError } from './actions';

export interface InstallResult { number: number; url: string; branch: string }
export interface InstallApi { install(repo: string): Promise<InstallResult> }

const API = 'https://api.github.com';
export const BRANCH = 'chore/install-catalyst';
export const TITLE = 'chore: install Catalyst';
export const BODY = `Installs Catalyst in this repo. Reactor made this change with a script.

## Changes

- Adds \`.xe/config/catalyst.json\`
- Adds a line to \`.gitignore\`
- Adds the Catalyst plugin to \`.claude/settings.json\`

## After you merge

Run \`npx catalyst init\` to pin the Catalyst package version.
`;
const IGNORE = '.xe/runs/';

/** The `.gitignore` text with the Catalyst line, or undefined when it is there. */
export function withIgnore(text: string | undefined): string | undefined {
  const cur = text ?? '';
  if (cur.split(/\r?\n/).some((l) => l.trim() === IGNORE)) return undefined;
  return `${cur}${cur === '' || cur.endsWith('\n') ? '' : '\n'}${cur === '' ? '' : '\n'}# Catalyst\n${IGNORE}\n`;
}

/** The `.claude/settings.json` text with the Catalyst plugin turned on, keeping every other setting. Throws when the file is not JSON. */
export function withPlugin(text: string | undefined): string {
  const j = (text?.trim() ? JSON.parse(text) : {}) as Record<string, unknown>;
  const obj = (k: string) => (j[k] && typeof j[k] === 'object' && !Array.isArray(j[k]) ? (j[k] as Record<string, unknown>) : {});
  j.extraKnownMarketplaces = { ...obj('extraKnownMarketplaces'), xerilium: { source: { source: 'github', repo: 'xerilium/ai-plugins' } } };
  j.enabledPlugins = { ...obj('enabledPlugins'), 'catalyst@xerilium': true };
  return `${JSON.stringify(j, null, 2)}\n`;
}

/**
 * @req FR:reactor/app/host.install
 * @req FR:reactor/app/host.install.safe
 */
export function createInstall({ env, fetch: fetchFn, token: tokenFn = () => getToken(env) }: { env: NodeJS.ProcessEnv; fetch?: Fetch; token?: () => Promise<string> }): InstallApi {
  const f: Fetch = fetchFn ?? ((url, init) => fetch(url, init) as never);
  return {
    async install(repo) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ActionError(400, 'That is not an owner/repo name.');
      let token: string;
      try { token = await tokenFn(); } catch (e) { throw new ActionError(401, e instanceof Error ? e.message : 'No GitHub sign-in.'); }
      const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
        const r = await f(`${API}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'catalyst-reactor', 'X-GitHub-Api-Version': '2022-11-28' }, ...(body ? { body: JSON.stringify(body) } : {}) });
        const json = await r.json().catch(() => undefined);
        if (!r.ok && r.status !== 404) throw new ActionError(r.status === 401 || r.status === 403 ? r.status : 502, (json as { message?: string } | undefined)?.message ?? `GitHub answered ${r.status}.`);
        return { status: r.status, json };
      };
      const text = async (path: string, ref: string): Promise<string | undefined> => {
        const r = await call('GET', `/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
        const c = (r.json as { content?: string } | undefined)?.content;
        return r.status === 404 || c === undefined ? undefined : Buffer.from(c, 'base64').toString('utf8');
      };
      const info = (await call('GET', `/repos/${repo}`)).json as { default_branch?: string };
      const base = info.default_branch ?? 'main';
      if ((await call('GET', `/repos/${repo}/contents/.xe/config/catalyst.json?ref=${encodeURIComponent(base)}`)).status !== 404) throw new ActionError(409, `${repo} is a Catalyst repo already.`);
      const head = (await call('GET', `/repos/${repo}/git/ref/heads/${base}`)).json as { object?: { sha?: string } };
      const sha = head.object?.sha;
      if (!sha) throw new ActionError(502, `GitHub did not answer the head of ${base}.`);
      const commit = (await call('GET', `/repos/${repo}/git/commits/${sha}`)).json as { tree?: { sha?: string } };
      let settings: string;
      try { settings = withPlugin(await text('.claude/settings.json', base)); } catch { throw new ActionError(422, '.claude/settings.json is not valid JSON, so Reactor left it alone.'); }
      const ignore = withIgnore(await text('.gitignore', base));
      const entry = (path: string, content: string) => ({ path, mode: '100644', type: 'blob', content });
      const tree = (await call('POST', `/repos/${repo}/git/trees`, { base_tree: commit.tree?.sha, tree: [entry('.xe/config/catalyst.json', '{}\n'), ...(ignore ? [entry('.gitignore', ignore)] : []), entry('.claude/settings.json', settings)] })).json as { sha?: string };
      const made = (await call('POST', `/repos/${repo}/git/commits`, { message: TITLE, tree: tree.sha, parents: [sha] })).json as { sha?: string };
      await call('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: made.sha }).catch((e: unknown) => { throw e instanceof ActionError && e.status === 502 && /already exists/i.test(e.message) ? new ActionError(409, `The branch ${BRANCH} is already in ${repo}. Look for its pull request.`) : e; });
      const pr = (await call('POST', `/repos/${repo}/pulls`, { title: TITLE, head: BRANCH, base, body: BODY })).json as { number?: number; html_url?: string };
      if (!pr.number || !pr.html_url) throw new ActionError(502, 'GitHub did not answer the pull request.');
      return { number: pr.number, url: pr.html_url, branch: BRANCH };
    },
  };
}
