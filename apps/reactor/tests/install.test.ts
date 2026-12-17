import { describe, expect, it } from 'vitest';
import { ActionError } from '../src/host/actions';
import { BRANCH, TITLE, bodyFor, createInstall, type Proc } from '../src/host/install';

type Call = { cmd: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv };

/** A scripted shell: nothing starts. `fail` makes a command fail; `files` is what exists in the clone. */
function shell(o: { fail?: (c: Call, n: number) => { code: number; out: string } | undefined; files?: string[]; status?: string } = {}) {
  const calls: Call[] = [];
  const removed: string[] = [];
  const proc: Proc = async (cmd, args, e) => {
    const c: Call = { cmd, args, ...(e.cwd ? { cwd: e.cwd } : {}), env: e.env };
    calls.push(c);
    const bad = o.fail?.(c, calls.filter((x) => x.cmd === cmd && x.args[0] === args[0]).length);
    if (bad) return bad;
    if (cmd === 'git' && args[0] === 'rev-parse') return { code: 0, out: 'main\n' };
    if (cmd === 'git' && args[0] === 'status') return { code: 0, out: o.status ?? ' M .gitignore\n' };
    if (cmd === 'gh' && args[0] === 'pr') return { code: 0, out: 'https://github.test/acme/web/pull/7\n' };
    return { code: 0, out: '' };
  };
  const written: Record<string, string> = {};
  const api = createInstall({ env: { PATH: 'x' }, proc, token: async () => 'tok', make: () => '/tmp/clone', remove: (d) => { removed.push(d); }, exists: (p) => (o.files ?? []).some((f) => p.endsWith(f)), writeText: (f, t) => { written[f] = t; } });
  return { api, calls, removed, written };
}
const names = (calls: Call[]) => calls.map((c) => `${c.cmd} ${c.args.slice(0, 2).join(' ')}`);

describe('install Catalyst', () => {
  // @req FR:reactor/app/host.install
  // @req FR:reactor/app/host.install.inputs
  // @req FR:reactor/app/host.install.title
  it('clones, installs the package, runs catalyst init with the inputs, commits, pushes, and opens one pull request', async () => {
    const { api, calls, removed, written } = shell();
    expect(await api.install({ repo: 'acme/web', platform: ['claude', 'cursor'], setup: 'manual' })).toEqual({ number: 7, url: 'https://github.test/acme/web/pull/7', branch: BRANCH });
    expect(names(calls)).toEqual(['gh repo clone', 'git rev-parse --abbrev-ref', 'git checkout -b', 'npm install --save-dev', 'npx catalyst init', 'git add -A', 'git status --porcelain', 'git commit -m', 'git push -u', 'gh pr create']);
    expect(calls.find((c) => c.args[0] === 'init' || c.args[1] === 'init')!.args).toEqual(['catalyst', 'init', '--platform', 'claude,cursor', '--setup', 'manual']);
    expect(calls.find((c) => c.args[0] === 'commit')!.args).toEqual(['commit', '-m', 'feat(init): Install Catalyst']);
    const pr = calls.find((c) => c.cmd === 'gh' && c.args[0] === 'pr')!.args;
    expect(pr).toEqual(expect.arrayContaining(['--title', TITLE, '--head', BRANCH, '--base', 'main', '--repo', 'acme/web']));
    // @req FR:reactor/app/host.launch.text
    expect(pr).not.toContain('--body');
    expect(written[pr[pr.indexOf('--body-file') + 1]!]).toBe(bodyFor(['claude', 'cursor'], 'manual'));
    expect(removed).toEqual(['/tmp/clone', '/tmp/clone.body.md']);
  });
  // @req FR:reactor/app/host.install.inputs
  it('defaults to Claude Code with Reactor setting it up, and refuses other values', async () => {
    const { api, calls } = shell();
    await api.install({ repo: 'acme/web' });
    expect(calls.find((c) => c.args[1] === 'init')!.args).toEqual(['catalyst', 'init', '--platform', 'claude', '--setup', 'auto']);
    await expect(shell().api.install({ repo: 'acme/web', platform: ['vim'] })).rejects.toMatchObject({ status: 400 });
    await expect(shell().api.install({ repo: 'acme/web', platform: [] })).rejects.toMatchObject({ status: 400 });
    await expect(shell().api.install({ repo: 'acme/web', setup: 'sure' })).rejects.toMatchObject({ status: 400 });
    await expect(shell().api.install({ repo: 'not a repo' })).rejects.toBeInstanceOf(ActionError);
  });
  // @req FR:reactor/app/host.install.title
  it('titles the commit and the pull request as a plain conventional commit with a capital first word', () => {
    expect(TITLE).toBe('feat(init): Install Catalyst');
    expect(TITLE).toMatch(/^[a-z]+\([a-z-]+\): [A-Z]/);
    expect(bodyFor(['claude'], 'auto')).not.toMatch(/AI-generated|🤖/);
    expect(bodyFor(['claude'], 'auto')).toContain('No AI was used');
  });
  // @req FR:reactor/app/host.install.token
  it('retries the package install once with NODE_AUTH_TOKEN from the sign-in when it fails', async () => {
    const { api, calls } = shell({ fail: (c, n) => (c.cmd === 'npm' && n === 1 ? { code: 1, out: 'E401' } : undefined) });
    await api.install({ repo: 'acme/web' });
    const npm = calls.filter((c) => c.cmd === 'npm');
    expect(npm).toHaveLength(2);
    expect(npm[0]!.env.NODE_AUTH_TOKEN).toBeUndefined();
    expect(npm[1]!.env.NODE_AUTH_TOKEN).toBe('tok');
    const bad = shell({ fail: (c) => (c.cmd === 'npm' ? { code: 1, out: 'E401' } : undefined) });
    await expect(bad.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('E401') });
    expect(bad.removed).toEqual(['/tmp/clone', '/tmp/clone.body.md']);
  });
  it('uses the package manager of the repo', async () => {
    const { api, calls } = shell({ files: ['pnpm-lock.yaml'] });
    await api.install({ repo: 'acme/web' });
    expect(calls.some((c) => c.cmd === 'pnpm' && c.args[0] === 'add')).toBe(true);
  });
  // @req FR:reactor/app/host.install.safe
  it('refuses a Catalyst repo, pushes nothing, and cleans up', async () => {
    const { api, calls, removed } = shell({ files: ['.xe/config/catalyst.json'] });
    await expect(api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409 });
    expect(calls.some((c) => c.args[0] === 'push' || c.args[0] === 'pr')).toBe(false);
    expect(removed).toEqual(['/tmp/clone', '/tmp/clone.body.md']);
  });
  // @req FR:reactor/app/host.install.safe
  it('says when init fails, changes nothing, or the branch is there, and always cleans up', async () => {
    const init = shell({ fail: (c) => (c.args[1] === 'init' ? { code: 1, out: 'boom' } : undefined) });
    await expect(init.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('boom') });
    expect(init.calls.some((c) => c.args[0] === 'commit' || c.args[0] === 'push')).toBe(false);
    const none = shell({ status: '' });
    await expect(none.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409 });
    expect(none.calls.some((c) => c.args[0] === 'push')).toBe(false);
    const there = shell({ fail: (c) => (c.args[0] === 'push' ? { code: 1, out: 'rejected: already exists' } : undefined) });
    await expect(there.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining(BRANCH) });
    for (const x of [init, none, there]) expect(x.removed).toEqual(['/tmp/clone', '/tmp/clone.body.md']);
  });
  // @req FR:reactor/app/host.install.can
  it('says which tool is missing, so Install is disabled with a reason', async () => {
    expect(await shell().api.can()).toEqual({ ok: true });
    for (const [cmd, word] of [['git', 'Git'], ['npx', 'Node.js'], ['gh', 'GitHub CLI']] as const) {
      const r = await shell({ fail: (c) => (c.cmd === cmd && c.args[0] === '--version' ? { code: 127, out: '' } : undefined) }).api.can();
      expect(r.ok).toBe(false);
      expect(r.reason).toContain(word);
    }
    expect((await shell({ fail: (c) => (c.args[0] === 'auth' ? { code: 1, out: '' } : undefined) }).api.can()).reason).toContain('gh auth login');
  });
});
