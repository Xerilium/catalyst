import { describe, expect, it } from 'vitest';
import { ActionError } from '../src/host/actions';
import { BODY, BRANCH, TITLE, createInstall, withIgnore, withPlugin } from '../src/host/install';

type Call = { method: string; url: string; body?: unknown };
const b64 = (s: string) => Buffer.from(s).toString('base64');

/** A fake GitHub: nothing leaves the process. `files` holds the repo files by path. */
function gh(files: Record<string, string> = {}, over: { refExists?: boolean } = {}) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    const path = url.replace('https://api.github.com', '');
    calls.push({ method: init.method, url: path, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
    const ok = (json: unknown, status = 200) => ({ ok: status < 300, status, json: async () => json });
    if (path === '/repos/acme/web') return ok({ default_branch: 'main' });
    const m = /^\/repos\/acme\/web\/contents\/([^?]+)/.exec(path);
    if (m) return files[m[1]!] === undefined ? ok({ message: 'Not Found' }, 404) : ok({ content: b64(files[m[1]!]!) });
    if (path === '/repos/acme/web/git/ref/heads/main') return ok({ object: { sha: 'head1' } });
    if (path === '/repos/acme/web/git/commits/head1') return ok({ tree: { sha: 'tree1' } });
    if (path === '/repos/acme/web/git/trees') return ok({ sha: 'tree2' }, 201);
    if (path === '/repos/acme/web/git/commits') return ok({ sha: 'commit2' }, 201);
    if (path === '/repos/acme/web/git/refs') return over.refExists ? ok({ message: 'Reference already exists' }, 422) : ok({}, 201);
    if (path === '/repos/acme/web/pulls') return ok({ number: 7, html_url: 'https://github.test/acme/web/pull/7' }, 201);
    return ok({ message: 'unexpected' }, 500);
  };
  return { calls, api: createInstall({ env: {}, fetch: fetch as never, token: async () => 'test-token' }) };
}

describe('install Catalyst', () => {
  // @req FR:reactor/app/host.install
  it('makes one branch, one commit of three files, and one pull request', async () => {
    const { api, calls } = gh({ '.gitignore': 'node_modules\n', '.claude/settings.json': JSON.stringify({ model: 'x', enabledPlugins: { 'a@b': true } }) });
    expect(await api.install('acme/web')).toEqual({ number: 7, url: 'https://github.test/acme/web/pull/7', branch: BRANCH });
    const tree = calls.find((c) => c.url.endsWith('/git/trees'))!.body as { base_tree: string; tree: { path: string; content: string }[] };
    expect(tree.base_tree).toBe('tree1');
    expect(tree.tree.map((t) => t.path)).toEqual(['.xe/config/catalyst.json', '.gitignore', '.claude/settings.json']);
    expect(tree.tree[1]!.content).toBe('node_modules\n\n# Catalyst\n.xe/runs/\n');
    expect(JSON.parse(tree.tree[2]!.content)).toMatchObject({ model: 'x', enabledPlugins: { 'a@b': true, 'catalyst@xerilium': true }, extraKnownMarketplaces: { xerilium: { source: { repo: 'xerilium/ai-plugins' } } } });
    expect(calls.find((c) => c.url.endsWith('/git/commits'))!.body).toMatchObject({ message: TITLE, parents: ['head1'] });
    expect(calls.find((c) => c.url.endsWith('/git/refs'))!.body).toEqual({ ref: `refs/heads/${BRANCH}`, sha: 'commit2' });
    expect(calls.find((c) => c.url.endsWith('/pulls'))!.body).toEqual({ title: TITLE, head: BRANCH, base: 'main', body: BODY });
    expect(BODY).not.toMatch(/AI-generated|🤖/);
  });
  // @req FR:reactor/app/host.install.safe
  it('refuses a repo that is a Catalyst repo already and writes nothing', async () => {
    const { api, calls } = gh({ '.xe/config/catalyst.json': '{}' });
    await expect(api.install('acme/web')).rejects.toMatchObject({ status: 409 });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('refuses a bad name, and says when the branch is there', async () => {
    await expect(gh().api.install('not a repo')).rejects.toBeInstanceOf(ActionError);
    await expect(gh({}, { refExists: true }).api.install('acme/web')).rejects.toMatchObject({ status: 409, message: expect.stringContaining(BRANCH) });
  });
  it('leaves a settings file it cannot parse alone', async () => {
    const { api, calls } = gh({ '.claude/settings.json': '{ nope' });
    await expect(api.install('acme/web')).rejects.toMatchObject({ status: 422 });
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
  it('adds no .gitignore change when the line is there', () => {
    expect(withIgnore('a\n.xe/runs/\n')).toBeUndefined();
    expect(withIgnore(undefined)).toBe('# Catalyst\n.xe/runs/\n');
    expect(JSON.parse(withPlugin(undefined)).enabledPlugins).toEqual({ 'catalyst@xerilium': true });
  });
});
