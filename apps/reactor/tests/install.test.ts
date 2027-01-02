import { describe, expect, it } from 'vitest';
import { ActionError } from '../src/host/actions';
import { BRANCH, IGNORE, TITLE, bodyFor, createInstall, parseLabels, upgradeTitle, type Proc } from '../src/host/install';

type Call = { cmd: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv };

/** A scripted shell: nothing starts. `fail` makes a command fail; `files` is what exists in the clone. */
function shell(o: { identify?: import('../src/host/driver/deps').BinIdentity; fail?: (c: Call, n: number) => { code: number; out: string } | undefined; files?: string[]; status?: string; texts?: Record<string, string>; labels?: string; /** Branches already on GitHub. */ refs?: string[]; /** Open pull requests by head branch. */ open?: Record<string, number>; /** The add step put no catalyst copy in the clone. */ noBin?: boolean } = {}) {
  const calls: Call[] = [];
  const removed: string[] = [];
  const proc: Proc = async (cmd, args, e) => {
    const c: Call = { cmd, args, ...(e.cwd ? { cwd: e.cwd } : {}), env: e.env };
    calls.push(c);
    const bad = o.fail?.(c, calls.filter((x) => x.cmd === cmd && x.args[0] === args[0]).length);
    if (bad) return bad;
    if (args.includes('--version') && args.includes('catalyst')) return { code: 0, out: '0.4.1\n' };
    if (cmd === 'git' && args[0] === 'rev-parse') return { code: 0, out: 'main\n' };
    if (cmd === 'git' && args[0] === 'diff') return { code: 0, out: o.status ?? '.gitignore\npackage.json\n' };
    if (cmd === 'npx' && args.includes('run')) return { code: 0, out: o.labels ?? '✅ Applied 3 label changes' };
    if (cmd === 'gh' && args[0] === 'api') { const prefix = args[1]!.replace(/^repos\/[^/]+\/[^/]+\/git\/matching-refs\//, 'refs/'); return { code: 0, out: JSON.stringify((o.refs ?? []).map((b) => ({ ref: `refs/heads/${b}` })).filter((r) => r.ref.startsWith(prefix))) }; }
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') { const head = args[args.indexOf('--head') + 1]!; const n = o.open?.[head]; return { code: 0, out: JSON.stringify(n ? [{ number: n, url: `https://github.test/acme/web/pull/${n}` }] : []) }; }
    if (cmd === 'gh' && args[0] === 'repo' && args[1] === 'view') return { code: 0, out: 'main\n' };
    if (cmd === 'gh' && args[0] === 'pr') return { code: 0, out: 'https://github.test/acme/web/pull/7\n' };
    return { code: 0, out: '' };
  };
  const written: Record<string, string> = {};
  const texts: Record<string, string> = { 'node_modules/@xerilium/catalyst/package.json': '{"version":"0.4.1"}', ...o.texts };
  const api = createInstall({ env: { PATH: 'x', GH_TOKEN: 'real' }, proc, token: async () => 'tok', make: () => '/tmp/clone', remove: (d) => { removed.push(d); }, exists: (p) => (!o.noBin && p.endsWith('node_modules/.bin/catalyst')) || (o.files ?? []).some((f) => p.endsWith(f)), writeText: (f, t) => { written[f] = t; }, ...(o.identify ? { identify: () => o.identify! } : {}), readText: (f) => { const k = Object.keys(texts).find((x) => f.endsWith(x)); return k === undefined ? undefined : texts[k]; } });
  return { api, calls, removed, written };
}
const names = (calls: Call[]) => calls.filter((c) => !(c.cmd === 'gh' && c.args[0] === 'api') && !(c.args.includes('--version') && c.args.includes('catalyst'))).map((c) => `${c.cmd} ${c.args.slice(0, 2).join(' ')}`);

describe('install Catalyst', () => {
  // @req FR:reactor/app/host.install
  // @req FR:reactor/app/host.install.inputs
  // @req FR:reactor/app/host.install.title
  it('clones, installs the package, runs catalyst init with the inputs, commits, pushes, and opens one pull request', async () => {
    const { api, calls, removed, written } = shell();
    expect(await api.install({ repo: 'acme/web', platform: ['claude', 'cursor'], setup: 'manual' })).toEqual({ number: 7, url: 'https://github.test/acme/web/pull/7', branch: BRANCH, labels: { applied: true, failed: [] } });
    expect(names(calls)).toEqual(['gh repo clone', 'git rev-parse --abbrev-ref', 'git checkout -b', 'npm install --save-dev', 'npx --no catalyst', 'npx --no catalyst', 'git add -A', 'git diff --cached', 'git commit -m', 'git push -u', 'gh pr create']);
    expect(calls.find((c) => c.args.includes('init'))!.args).toEqual(['--no', 'catalyst', 'init', '--platform', 'claude,cursor', '--setup', 'manual']);
    // @req FR:reactor/app/host.trailer
    expect(calls.find((c) => c.args[0] === 'commit')!.args).toEqual(['commit', '-m', 'feat(init): Install Catalyst\n\nCo-authored-by: Catalyst Reactor <catalyst-noreply@xerilium.com>']);
    const pr = calls.find((c) => c.cmd === 'gh' && c.args[0] === 'pr')!.args;
    expect(pr).toEqual(expect.arrayContaining(['--title', TITLE, '--head', BRANCH, '--base', 'main', '--repo', 'acme/web']));
    // @req FR:reactor/app/host.launch.text
    expect(pr).not.toContain('--body');
    expect(written[pr[pr.indexOf('--body-file') + 1]!]).toBe(bodyFor(['claude', 'cursor'], 'manual', true));
    expect(removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
  });
  // @req FR:reactor/app/host.install.inputs
  it('defaults to Claude Code with Reactor setting it up, and refuses other values', async () => {
    const { api, calls } = shell();
    await api.install({ repo: 'acme/web' });
    expect(calls.find((c) => c.args.includes('init'))!.args).toEqual(['--no', 'catalyst', 'init', '--platform', 'claude', '--setup', 'auto']);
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
    await expect(bad.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 502, message: 'The package registry denied access. Check your token.', detail: { details: expect.stringContaining('E401') } });
    expect(bad.removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
  });
  // @req FR:reactor/app/host.install.token
  it('gives the token only after a denied sign-in, and then runs no install script', async () => {
    const other = shell({ fail: (c) => (c.cmd === 'npm' ? { code: 1, out: 'ERESOLVE could not resolve' } : undefined) });
    await expect(other.api.install({ repo: 'acme/web' })).rejects.toBeTruthy();
    expect(other.calls.filter((c) => c.cmd === 'npm')).toHaveLength(1);
    const denied = shell({ fail: (c, n) => (c.cmd === 'npm' && n === 1 ? { code: 1, out: 'npm error code E401' } : undefined) });
    await denied.api.install({ repo: 'acme/web' });
    const [first, second] = denied.calls.filter((c) => c.cmd === 'npm');
    expect(first!.args).not.toContain('--ignore-scripts');
    expect(second!.args).toContain('--ignore-scripts');
    expect(second!.env).toMatchObject({ NODE_AUTH_TOKEN: 'tok', npm_config_ignore_scripts: 'true', YARN_ENABLE_SCRIPTS: 'false' });
  });
  it('uses the package manager of the repo', async () => {
    const { api, calls } = shell({ files: ['pnpm-lock.yaml'] });
    await api.install({ repo: 'acme/web' });
    expect(calls.some((c) => c.cmd === 'pnpm' && c.args[0] === 'add')).toBe(true);
  });
  // @req FR:reactor/app/host.install.inputs
  // @req FR:reactor/app/host.install.root
  it('adds the package at the workspace root only when the repo is a workspace: pnpm with -w, Yarn 1 with -W, Yarn Berry with neither', async () => {
    const add = async (pm: 'pnpm' | 'yarn', files: string[] = [], texts: Record<string, string> = { 'pnpm-workspace.yaml': 'packages: [a]' }) => { const s = shell({ files: [...files, ...Object.keys(texts)], texts }); await s.api.install({ repo: 'acme/web', pm }); return s.calls.find((c) => c.cmd === pm && c.args[0] === 'add')!.args; };
    expect(await add('pnpm')).toEqual(['add', '-D', '-w', expect.stringContaining('@xerilium/catalyst')]);
    expect(await add('pnpm', [], { 'package.json': '{"workspaces":["a"]}' })).toEqual(['add', '-D', '-w', expect.stringContaining('@xerilium/catalyst')]);
    expect(await add('yarn')).toEqual(['add', '-D', '-W', expect.stringContaining('@xerilium/catalyst')]);
    expect(await add('yarn', ['.yarnrc.yml'])).toEqual(['add', '-D', expect.stringContaining('@xerilium/catalyst')]);
  });
  // @req FR:reactor/app/host.install.root
  it('adds with no root flag when the repo is no workspace, and tries again with no flag when the tool says the flag needs a workspace', async () => {
    const plain = shell({ files: ['pnpm-lock.yaml'], texts: { 'package.json': '{"name":"x"}' } });
    await plain.api.install({ repo: 'acme/web' });
    expect(plain.calls.find((c) => c.cmd === 'pnpm' && c.args[0] === 'add')!.args).toEqual(['add', '-D', expect.stringContaining('@xerilium/catalyst')]);
    // A workspace marker the check missed: the tool refuses the flag, and the second try drops it.
    const odd = shell({ files: ['pnpm-lock.yaml', 'pnpm-workspace.yaml'], fail: (c) => (c.cmd === 'pnpm' && c.args.includes('-w') ? { code: 1, out: ' ERR_PNPM_NOT_IN_WORKSPACE  --workspace-root may only be used inside a workspace' } : undefined) });
    await odd.api.install({ repo: 'acme/web' });
    const adds = odd.calls.filter((c) => c.cmd === 'pnpm' && c.args[0] === 'add').map((c) => c.args.includes('-w'));
    expect(adds).toEqual([true, false]);
  });
  // @req FR:reactor/app/host.install.root
  it('names the cause when the add still reaches a workspace root without the flag', async () => {
    const s = shell({ files: ['pnpm-lock.yaml'], fail: (c) => (c.args[0] === 'add' ? { code: 1, out: ' ERR_PNPM_ADDING_TO_ROOT  Running this command will add the dependency to the workspace root' } : undefined) });
    await expect(s.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'Add Catalyst to the root of this workspace repo.' });
  });
  // @req FR:reactor/app/host.install.pm
  it('adds the package and runs catalyst init with the package manager the owner picked, and says when it is not installed', async () => {
    const run = async (pm: 'npm' | 'pnpm' | 'yarn' | 'bun') => { const s = shell({ files: ['package-lock.json'] }); await s.api.install({ repo: 'acme/web', pm }); return names(s.calls).filter((n) => !n.startsWith('git') && !n.startsWith('gh')); };
    expect(await run('pnpm')).toEqual(['pnpm --version', 'pnpm add -D', 'pnpm exec catalyst', 'pnpm exec catalyst']);
    expect(await run('yarn')).toEqual(['yarn --version', 'yarn add -D', 'yarn catalyst init', 'yarn catalyst run']);
    expect(await run('bun')).toEqual(['bun --version', 'bun add --dev', 'bunx catalyst init', 'bunx catalyst run']);
    expect(await run('npm')).toEqual(['npm install --save-dev', 'npx --no catalyst', 'npx --no catalyst']);
    await expect(shell().api.install({ repo: 'acme/web', pm: 'deno' as never })).rejects.toMatchObject({ status: 400 });
    const none = shell({ fail: (c) => (c.cmd === 'pnpm' && c.args[0] === '--version' ? { code: 127, out: 'not found' } : undefined) });
    await expect(none.api.install({ repo: 'acme/web', pm: 'pnpm' })).rejects.toMatchObject({ message: expect.stringContaining('The tool you picked is not installed') });
    expect(none.calls.some((c) => c.cmd === 'gh' && c.args[1] === 'clone')).toBe(false);
  });
  // @req FR:reactor/app/host.upgrade
  // @req FR:reactor/app/host.install.pm
  it('upgrades with the package manager the owner picked', async () => {
    const s = shell({ files: ['.xe/config/catalyst.json'], texts: { 'package.json': JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.1.0' } }) } });
    await s.api.upgrade({ repo: 'acme/web', version: '9.9.9', pm: 'yarn' });
    expect(names(s.calls)).toEqual(expect.arrayContaining(['yarn add -D', 'yarn catalyst init']));
  });
  // @req FR:reactor/app/host.install.safe
  it('refuses a Catalyst repo, pushes nothing, and cleans up', async () => {
    const { api, calls, removed } = shell({ files: ['.xe/config/catalyst.json'] });
    await expect(api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409 });
    expect(calls.some((c) => c.args[0] === 'push' || c.args[0] === 'pr')).toBe(false);
    expect(removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
  });
  // @req FR:reactor/app/host.install.safe
  it('says when init fails, changes nothing, or the branch is there, and always cleans up', async () => {
    const init = shell({ fail: (c) => (c.args.includes('init') ? { code: 1, out: 'boom' } : undefined) });
    await expect(init.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 502, detail: { details: expect.stringContaining('boom') } });
    expect(init.calls.some((c) => c.args[0] === 'commit' || c.args[0] === 'push')).toBe(false);
    const none = shell({ status: '' });
    await expect(none.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409 });
    expect(none.calls.some((c) => c.args[0] === 'push')).toBe(false);
    const there = shell({ fail: (c) => (c.args[0] === 'push' ? { code: 1, out: 'rejected: already exists' } : undefined) });
    await expect(there.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409, detail: { code: 'branch-exists', branch: BRANCH } });
    for (const x of [init, none, there]) expect(x.removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
  });
  // @req FR:reactor/app/host.install.ignore
  it('ignores node_modules, .git, and build output in the clone, adds node_modules to .gitignore, and refuses a staged node_modules path', async () => {
    const { api, written } = shell({ texts: { '.gitignore': 'dist/\n' } });
    await api.install({ repo: 'acme/web' });
    const exclude = written['/tmp/clone/.git/info/exclude']!;
    for (const p of ['node_modules/', '.git/', 'dist/', 'build/', 'out/', 'coverage/']) expect(exclude.split('\n')).toContain(p);
    expect(IGNORE).toContain('node_modules/');
    expect(written['/tmp/clone/.gitignore']).toBe('dist/\nnode_modules/\n');
    const has = shell({ texts: { '.gitignore': '/node_modules\n' } });
    await has.api.install({ repo: 'acme/web' });
    expect(has.written['/tmp/clone/.gitignore']).toBeUndefined();
    const bad = shell({ status: 'package.json\nnode_modules/x/index.js\n' });
    await expect(bad.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 500, message: expect.stringContaining('node_modules') });
    expect(bad.calls.some((c) => c.args[0] === 'commit' || c.args[0] === 'push')).toBe(false);
  });
  // @req FR:reactor/app/host.install.labels
  it('runs init with no GitHub access, then syncs the labels only when asked, and reports each failed label without stopping the pull request', async () => {
    const on = shell({ labels: "⚠️  Labels: couldn't set up Status: ✅ Ready (HTTP 403). Steps that need it are skipped until it exists.\n⚠️  Labels: couldn't merge wontfix into Resolution: Won't fix (not found). It stays; rerun to finish.\n⚠️  Labels: 2 of 9 changes failed." });
    const r = await on.api.install({ repo: 'acme/web' });
    const init = on.calls.find((c) => c.args.includes('init'))!;
    expect(init.env.GH_TOKEN).toBe('');
    expect(init.env.GITHUB_TOKEN).toBe('');
    expect(init.env.GH_CONFIG_DIR).toBe('/tmp/clone.gh');
    const sync = on.calls.find((c) => c.args.includes('run'))!;
    expect(sync.args).toEqual(['--no', 'catalyst', 'run', 'sync-repo-labels']);
    expect(sync.env.GH_TOKEN).toBe('real');
    expect(r.labels).toEqual({ applied: true, failed: [{ label: 'Status: ✅ Ready', reason: 'HTTP 403' }, { label: 'wontfix', reason: 'not found' }] });
    expect(r.number).toBe(7);
    const off = shell();
    expect((await off.api.install({ repo: 'acme/web', labels: false })).labels).toBeUndefined();
    expect(off.calls.some((c) => c.args.includes('run'))).toBe(false);
    const broke = shell({ fail: (c) => (c.args.includes('run') ? { code: 1, out: 'npm ERR! boom' } : undefined) });
    const b = await broke.api.install({ repo: 'acme/web' });
    expect(b.labels).toEqual({ applied: false, failed: [], note: expect.stringContaining('boom') });
    expect(b.number).toBe(7);
    expect(parseLabels('⚠️  Labels: skipped. Sign in with `gh auth login`, then run it.')).toEqual({ applied: false, failed: [], note: 'Sign in with `gh auth login`, then run it.' });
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

describe('a branch left from an earlier run', () => {
  // @req FR:reactor/app/host.install.branch
  it('answers the open pull request of the branch before it clones, and changes nothing', async () => {
    const { api, calls } = shell({ refs: [BRANCH], open: { [BRANCH]: 12 } });
    await expect(api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409, detail: { code: 'pr-open', branch: BRANCH, pr: { number: 12, url: 'https://github.test/acme/web/pull/12' } } });
    expect(calls.some((c) => c.args[0] === 'clone' || c.args[1] === 'clone' || c.args[0] === 'push')).toBe(false);
  });
  // @req FR:reactor/app/host.install.branch
  it('answers a branch with no pull request, then opens the pull request from it or starts over on the next free name', async () => {
    const left = shell({ refs: [BRANCH] });
    await expect(left.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('with no PR'), detail: { code: 'branch-exists', branch: BRANCH } });
    expect(left.calls.some((c) => c.args[1] === 'clone')).toBe(false);
    const reuse = shell({ refs: [BRANCH] });
    expect(await reuse.api.install({ repo: 'acme/web', branch: 'reuse' })).toEqual({ number: 7, url: 'https://github.test/acme/web/pull/7', branch: BRANCH });
    expect(names(reuse.calls)).toEqual(['gh pr list', 'gh repo view', 'gh pr create']);
    expect(reuse.calls.at(-1)!.args).toEqual(expect.arrayContaining(['--head', BRANCH, '--base', 'main', '--title', TITLE]));
    const fresh = shell({ refs: [BRANCH, `${BRANCH}-2`] });
    expect((await fresh.api.install({ repo: 'acme/web', branch: 'new' })).branch).toBe(`${BRANCH}-3`);
    expect(fresh.calls.find((c) => c.args[0] === 'checkout')!.args).toEqual(['checkout', '-b', `${BRANCH}-3`]);
  });
  // @req FR:reactor/app/host.install.branch
  it('does the same for an upgrade branch', async () => {
    const files = ['.xe/config/catalyst.json'];
    const open = shell({ files, refs: ['chore/upgrade-catalyst-1.2.3'], open: { 'chore/upgrade-catalyst-1.2.3': 9 } });
    await expect(open.api.upgrade({ repo: 'acme/web', version: '1.2.3' })).rejects.toMatchObject({ status: 409, detail: { code: 'pr-open', pr: { number: 9 } } });
    const fresh = shell({ files, refs: ['chore/upgrade-catalyst-1.2.3'] });
    expect((await fresh.api.upgrade({ repo: 'acme/web', version: '1.2.3', branch: 'new' })).branch).toBe('chore/upgrade-catalyst-1.2.3-2');
  });
});

describe('a failure the owner can act on', () => {
  // @req FR:reactor/app/host.install.error
  it('says a version is not published yet when the registry does not have it, with the raw output as details', async () => {
    const out = 'ERR_PNPM_NO_MATCHING_VERSION No matching version found for @xerilium/catalyst@0.4.2\nThe latest release of @xerilium/catalyst is "0.4.1".';
    const { api } = shell({ files: ['.xe/config/catalyst.json', 'pnpm-lock.yaml'], fail: (c) => (c.cmd === 'pnpm' ? { code: 1, out } : undefined) });
    const e = await api.upgrade({ repo: 'acme/web', version: '0.4.2' }).catch((x: unknown) => x as ActionError);
    expect(e).toMatchObject({ status: 502, message: 'Catalyst 0.4.2 is not published yet.' });
    expect((e as ActionError).detail.details).toContain('ERR_PNPM_NO_MATCHING_VERSION');
    expect((e as ActionError).message).not.toMatch(/pnpm|npm |yarn|package/i);
  });
  // @req FR:reactor/app/host.install.error
  // @req FR:reactor/sweep-driver/cause
  it('names the cause of a failed package or init step only when the output shows it, else says the plain sentence, with the error line apart', async () => {
    const odd = shell({ files: ['.xe/config/catalyst.json', 'package-lock.json'], texts: { 'package-lock.json': JSON.stringify({ packages: { 'node_modules/@xerilium/catalyst': { version: '0.4.1' } } }) }, fail: (c) => (c.cmd === 'npm' ? { code: 1, out: 'added 1 package\nnpm error something we do not know\nnpm error A complete log of this run can be found in /Users/me/.npm/x.log' } : undefined) });
    const e = await odd.api.upgrade({ repo: 'acme/web', version: '0.4.2' }).catch((x: unknown) => x as ActionError);
    expect(e).toMatchObject({ status: 502, message: 'Could not upgrade Catalyst in acme / web.', detail: { generic: true, details: 'npm error something we do not know' } });
    const full = shell({ fail: (c) => (c.args.includes('init') ? { code: 1, out: 'Error: ENOSPC: no space left on device, write' } : undefined) });
    await expect(full.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'The disk is full. Free some space.' });
    const init = shell({ fail: (c) => (c.args.includes('init') ? { code: 1, out: 'boom' } : undefined) });
    await expect(init.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'Could not install Catalyst in acme / web.', detail: { generic: true } });
    // A module that does not load names the plain cause, and a clone with no copy of its own runs no catalyst. @req FR:reactor/sweep-driver/status.deps
    const mod = shell({ fail: (c) => (c.args.includes('init') ? { code: 1, out: "Error: Cannot find module 'rxjs'\nRequire stack:\n- ~/.npm/_npx/def969/node_modules/inquirer/lib/x.js" } : undefined) });
    await expect(mod.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'Catalyst is not installed in acme / web.', detail: { details: expect.stringContaining("Cannot find module 'rxjs'") } });
    const nobin = shell({ noBin: true });
    await expect(nobin.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'Catalyst is not installed in acme / web.' });
    expect(nobin.calls.some((c) => c.args.includes('init'))).toBe(false);
  });
  // @req FR:reactor/app/host.install.error
  it('says the cause of a failed clone, push, and pull request in one short sentence, with the output apart', async () => {
    const clone = shell({ fail: (c) => (c.args[1] === 'clone' ? { code: 1, out: 'HTTP 404' } : undefined) });
    await expect(clone.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'GitHub did not find the repo.', detail: { details: 'HTTP 404' } });
    const push = shell({ fail: (c) => (c.args[0] === 'push' ? { code: 1, out: 'permission denied' } : undefined) });
    await expect(push.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'GitHub denied your account access to the repo.', detail: { details: 'permission denied' } });
    const pr = shell({ fail: (c) => (c.args[0] === 'pr' && c.args[1] === 'create' ? { code: 1, out: 'GraphQL error' } : undefined) });
    await expect(pr.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: `GitHub did not open the PR from ${BRANCH}.`, detail: { details: 'GraphQL error' } });
  });
});

const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/@xerilium/catalyst': { version: v } } });
describe('upgrade Catalyst', () => {
  // @req FR:reactor/app/host.upgrade
  // @req FR:reactor/app/host.upgrade.title
  it('clones, sets the package to the version, runs init with manual setup and no GitHub access, commits, pushes, and opens one pull request', async () => {
    const { api, calls, removed, written } = shell({ files: ['.xe/config/catalyst.json', 'package-lock.json'], texts: { 'package-lock.json': lock('0.4.1'), 'package.json': '{"devDependencies":{"@xerilium/catalyst":"^0.4.1"}}' } });
    expect(await api.upgrade({ repo: 'acme/web', version: '1.2.3' })).toEqual({ number: 7, url: 'https://github.test/acme/web/pull/7', branch: 'chore/upgrade-catalyst-1.2.3' });
    expect(names(calls)).toEqual(['gh repo clone', 'git rev-parse --abbrev-ref', 'git checkout -b', 'npm install --save-dev', 'npx --no catalyst', 'git add -A', 'git diff --cached', 'git commit -m', 'git push -u', 'gh pr create']);
    expect(calls.find((c) => c.cmd === 'npm')!.args).toEqual(['install', '--save-dev', '@xerilium/catalyst@1.2.3']);
    const init = calls.find((c) => c.args.includes('init'))!;
    expect(init.args).toEqual(['--no', 'catalyst', 'init', '--setup', 'manual']);
    expect(init.env.GH_TOKEN).toBe('');
    expect(calls.find((c) => c.args[0] === 'commit')!.args).toEqual(['commit', '-m', 'chore(catalyst): Upgrade Catalyst to v1.2.3\n\nCo-authored-by: Catalyst Reactor <catalyst-noreply@xerilium.com>']);
    expect(upgradeTitle('1.2.3')).toMatch(/^[a-z]+\([a-z-]+\): [A-Z]/);
    expect(written['/tmp/clone/.git/info/exclude']).toContain('node_modules/');
    expect(removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
  });
  // @req FR:reactor/app/host.upgrade.safe
  // @req FR:reactor/app/host.install.error
  it('refuses a bad version, a repo with no Catalyst, and a repo at or above the version, and cleans up', async () => {
    await expect(shell().api.upgrade({ repo: 'acme/web', version: 'latest' })).rejects.toMatchObject({ status: 400 });
    await expect(shell().api.upgrade({ repo: 'nope', version: '1.2.3' })).rejects.toMatchObject({ status: 400 });
    const plain = shell();
    await expect(plain.api.upgrade({ repo: 'acme/web', version: '1.2.3' })).rejects.toMatchObject({ status: 409 });
    expect(plain.removed).toEqual(['/tmp/clone', '/tmp/clone.body.md', '/tmp/clone.gh']);
    for (const v of ['1.2.3', '1.3.0', '1.2.3-dev']) {
      const at = shell({ files: ['.xe/config/catalyst.json', 'package-lock.json'], texts: { 'package-lock.json': lock(v), 'package.json': '{"devDependencies":{"@xerilium/catalyst":"^1.0.0"}}' } });
      await expect(at.api.upgrade({ repo: 'acme/web', version: '1.2.3' })).rejects.toMatchObject({ status: 409, message: 'acme/web is up to date.', detail: { code: 'up-to-date' } });
      expect(at.calls.some((c) => c.args[0] === 'push')).toBe(false);
    }
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('stops before catalyst init only when the bin comes from another package, with the evidence', async () => {
    const bad = shell({ identify: { ours: false, at: '/tmp/clone/node_modules/other/bin.js' }, fail: (c) => (c.args.includes('--version') ? { code: 0, out: '1.3.0\n' } : undefined) });
    await expect(bad.api.install({ repo: 'acme/web' })).rejects.toMatchObject({ message: 'acme/web has a different catalyst command. Remove that package, then try again.', detail: { details: expect.stringContaining('resolves to node_modules/other/bin.js') } });
    expect(bad.calls.some((c) => c.args.includes('init'))).toBe(false);
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('goes on when the package is right and its command prints another number', async () => {
    const ok = shell({ identify: { ours: true, at: '/tmp/clone/node_modules/@xerilium/catalyst/bin/catalyst.js' }, fail: (c) => (c.args.includes('--version') ? { code: 0, out: 'catalyst 0.4.2\n' } : undefined) });
    await ok.api.install({ repo: 'acme/web' });
    expect(ok.calls.some((c) => c.args.includes('init'))).toBe(true);
  });
});

describe('upgrade reset', () => {
  /** @req FR:reactor/app/host.upgrade.options */
  it('starts the upgrade branch again from the default branch, pushes over it with a lease, and keeps the open PR', async () => {
    const s = shell({ refs: ['chore/upgrade-catalyst-0.5.0'], open: { 'chore/upgrade-catalyst-0.5.0': 12 }, files: ['.xe/config/catalyst.json'] });
    const r = await s.api.upgrade({ repo: 'acme/web', version: '0.5.0', mode: 'reset' });
    expect(r).toMatchObject({ number: 12, branch: 'chore/upgrade-catalyst-0.5.0' });
    expect(s.calls.find((c) => c.cmd === 'git' && c.args[0] === 'push')!.args).toEqual(['push', '--force-with-lease', '-u', 'origin', 'chore/upgrade-catalyst-0.5.0']);
    expect(s.calls.some((c) => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create')).toBe(false);
    // Without reset, the same branch is refused.
    const no = shell({ refs: ['chore/upgrade-catalyst-0.5.0'], open: { 'chore/upgrade-catalyst-0.5.0': 12 }, files: ['.xe/config/catalyst.json'] });
    await expect(no.api.upgrade({ repo: 'acme/web', version: '0.5.0' })).rejects.toMatchObject({ status: 409 });
  });
});
