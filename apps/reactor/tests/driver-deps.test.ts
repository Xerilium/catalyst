import { describe, expect, it } from 'vitest';
import { binIdentity, catalystCmd, createDeps, installOf, localBin, type DepsExec, type DepsResult } from '../src/host/driver/deps';

const fake = (out: { code: number; out: string } = { code: 0, out: '' }, says = '1.0.0') => {
  const calls: { cmd: string; args: string[]; cwd: string }[] = [];
  const exec: DepsExec = async (cmd, args, o) => { calls.push({ cmd, args, cwd: o.cwd }); return args.includes('--version') ? { code: 0, out: says } : out; };
  return { exec, calls };
};

describe('a Catalyst that has no pr command', () => {
  const mk = () => createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('.bin/catalyst'), platform: 'darwin', version: () => '0.4.1', stamp: () => 's' });
  const ex = (help: string): DepsExec => async (_c, args) => (args.includes('--version') ? { code: 0, out: '0.4.1' } : args.includes('--help') ? { code: 0, out: help } : { code: 0, out: '' });
  // @req FR:reactor/sweep-driver/status.deps.command
  it('refuses to run a command the installed Catalyst does not list, and names its version and the command', async () => {
    const r = await mk().ensure('/a', 'o/a', ex('Commands:\n  init  Set up\n  run   Run a playbook'), {}, undefined, 'pr');
    expect(r).toMatchObject({ ok: false, catalyst: 'old', error: 'Catalyst 0.4.1 in o/a has no pr command. Upgrade Catalyst in the repo. Reactor did not run.' });
  });
  // @req FR:reactor/sweep-driver/status.deps.command
  it('runs when the help lists the command, and asks for no help when no command is needed', async () => {
    const r = await mk().ensure('/a', 'o/a', ex('Commands:\n  init  Set up\n  pr    Update a PR'), {}, undefined, 'pr');
    expect(r.ok).toBe(true);
    const calls: string[] = [];
    const plain = await mk().ensure('/b', 'o/a', async (c, a) => { calls.push(a.at(-1)!); return { code: 0, out: '0.4.1' }; }, {});
    expect(plain.ok).toBe(true);
    expect(calls).toEqual(['--ignore-scripts', '--version']);
  });
});

describe('install of the repo before catalyst runs', () => {
  // @req FR:reactor/sweep-driver/status.deps
  it('runs the install its lock file names, else npm, and never a fetch of catalyst', () => {
    const has = (...files: string[]) => (p: string) => files.some((f) => p.endsWith(f));
    expect(installOf('/r', has('pnpm-lock.yaml'))).toEqual(['pnpm', ['install', '--ignore-scripts']]);
    expect(installOf('/r', has('yarn.lock'))).toEqual(['yarn', ['install', '--ignore-scripts']]);
    expect(installOf('/r', has('bun.lock'))).toEqual(['bun', ['install', '--ignore-scripts']]);
    expect(installOf('/r', has('package-lock.json'))).toEqual(['npm', ['install', '--ignore-scripts']]);
    expect(installOf('/r', has())).toEqual(['npm', ['install', '--ignore-scripts']]);
    // The command a customer runs, with no download. @req FR:reactor/sweep-driver/status.deps
    expect(catalystCmd('npm', ['pr', '7'])).toEqual(['npx', ['--no', 'catalyst', 'pr', '7']]);
    expect(catalystCmd('pnpm', ['pr', '7'])).toEqual(['pnpm', ['exec', 'catalyst', 'pr', '7']]);
    expect(catalystCmd('yarn', ['pr'])).toEqual(['yarn', ['catalyst', 'pr']]);
    expect(catalystCmd('bun', ['pr'])).toEqual(['bunx', ['catalyst', 'pr']]);
    expect(localBin('/r', 'darwin')).toBe('/r/node_modules/.bin/catalyst');
    expect(localBin('/r', 'win32')).toMatch(/catalyst\.cmd$/);
  });
  // @req FR:reactor/sweep-driver/status.deps
  it('installs once per folder, and not at all when Catalyst is in node_modules', async () => {
    const f = fake();
    const deps = createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('.bin/catalyst'), platform: 'darwin', version: () => '1.0.0', stamp: () => 's' });
    const cmd = (r: DepsResult) => (r.ok ? r.cmd(['pr', '1']) : r.error);
    expect(cmd(await deps.ensure('/a', 'o/a', f.exec, {}))).toEqual(['pnpm', ['exec', 'catalyst', 'pr', '1']]);
    expect(cmd(await deps.ensure('/a', 'o/a', f.exec, {}))).toEqual(['pnpm', ['exec', 'catalyst', 'pr', '1']]);
    expect(f.calls).toEqual([{ cmd: 'pnpm', args: ['install', '--ignore-scripts'], cwd: '/a' }, { cmd: 'pnpm', args: ['exec', 'catalyst', '--version'], cwd: '/a' }]);
    const there = fake();
    expect(await createDeps({ exists: (p) => p.endsWith('node_modules/@xerilium/catalyst/package.json') || p.endsWith('.bin/catalyst'), platform: 'darwin', version: () => '1.0.0', stamp: () => 's' }).ensure('/b', 'o/b', there.exec, {})).toMatchObject({ ok: true });
    expect(there.calls.map((c) => c.args.at(-1))).toEqual(['--version']);
  });
  // @req FR:reactor/sweep-driver/status.deps
  // @req FR:reactor/sweep-driver/cause
  it('names the cause of a failed install, else a plain sentence, keeps the error line apart, and tries again next time', async () => {
    const net = fake({ code: 1, out: 'npm error code ENOTFOUND\nnpm error network request failed' });
    const deps = createDeps({ exists: () => false });
    expect(await deps.ensure('/a', 'o/a', net.exec, {})).toMatchObject({ ok: false, error: 'Reactor could not reach the package registry. Check your network.', details: 'npm error code ENOTFOUND' });
    const odd = fake({ code: 1, out: 'something odd' });
    expect(await deps.ensure('/a', 'o/a', odd.exec, {})).toMatchObject({ ok: false, error: 'Could not install the dependencies of o/a.' });
    expect(odd.calls).toHaveLength(1);
    // An install that leaves no bin names the plain cause, and runs no npx.
    const none = fake();
    expect(await createDeps({ exists: () => false }).ensure('/c', 'o/c', none.exec, {})).toMatchObject({ ok: false, error: 'Catalyst is not installed in o/c.' });
    expect(none.calls.map((c) => c.cmd)).toEqual(['npm']);
  });
});

describe('the catalyst that runs is the Catalyst package', () => {
  const has = (...f: string[]) => (p: string) => f.some((x) => p.endsWith(x));
  const mk = (over: Parameters<typeof createDeps>[0] = {}) => createDeps({ exists: has('pnpm-lock.yaml', '.bin/catalyst'), platform: 'darwin', version: () => '0.4.1', stamp: () => 'a', ...over });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('passes when `catalyst --version` prints the installed version, after the install, in that order', async () => {
    const f = fake({ code: 0, out: '' }, 'catalyst 0.4.1');
    expect(await mk().ensure('/w', 'o/r', f.exec, {})).toMatchObject({ ok: true });
    expect(f.calls.map((c) => [c.cmd, ...c.args].join(' '))).toEqual(['pnpm install --ignore-scripts', 'pnpm exec catalyst --version']);
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('fails loudly with the bin, the output, and the version when the bin comes from another package, and runs no other command', async () => {
    const f = fake({ code: 0, out: '' }, '1.3.0');
    const r = await mk({ identify: () => ({ ours: false, at: '/w/node_modules/other/cli.js' }) }).ensure('/w', 'o/r', f.exec, {});
    expect(r).toMatchObject({ ok: false, catalyst: 'wrong', error: 'The catalyst command in o/r comes from another package. Reactor did not run.' });
    const d = (r as { details: string }).details;
    expect(d).toContain('node_modules/.bin/catalyst resolves to node_modules/other/cli.js');
    expect(d).not.toContain('/w/');
    expect(d).toContain('0.4.1');
    expect(d).toContain('printed 1.3.0');
    expect(f.calls).toHaveLength(2);
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('is no wrong package when the bin is the package and prints another number: it runs, with a plain note', async () => {
    const f = fake({ code: 0, out: '' }, 'Catalyst plugin 0.4.2');
    const r = await mk({ identify: () => ({ ours: true, at: '/w/node_modules/@xerilium/catalyst/bin.js' }) }).ensure('/w', 'o/r', f.exec, {});
    expect(r).toMatchObject({ ok: true, note: 'Catalyst CLI reports 0.4.2, package is 0.4.1.' });
    // A bin that shows nothing about itself is no proof of a wrong package.
    expect(await mk({ identify: () => ({ ours: undefined }) }).ensure('/w2', 'o/r', f.exec, {})).toMatchObject({ ok: true });
  });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('fails when the version command fails, or when the install left no copy', async () => {
    const bad: DepsExec = async (_c, a) => (a.includes('--version') ? { code: 1, out: 'error: too many arguments.' } : { code: 0, out: '' });
    // The package of the bin is right, but its command fails: a plain error, never the replace decision. @req FR:reactor/sweep-driver/status.deps.identity
    const failed = await mk({ identify: () => ({ ours: true, at: '/w/node_modules/@xerilium/catalyst/bin.js' }) }).ensure('/w', 'o/r', bad, {});
    expect(failed).toMatchObject({ ok: false, error: 'Catalyst in o/r did not answer its version check. Reactor did not run.' });
    expect((failed as { catalyst?: string }).catalyst).toBeUndefined();
    expect(await mk({ identify: () => ({ ours: false, at: '/x' }) }).ensure('/w', 'o/r', bad, {})).toMatchObject({ ok: false, catalyst: 'wrong' });
    const f = fake();
    expect(await mk({ version: () => undefined }).ensure('/w', 'o/r', f.exec, {})).toMatchObject({ ok: false, catalyst: 'missing', error: 'Catalyst is not installed in o/r.' });
    expect(f.calls.every((c) => !c.args.includes('--version'))).toBe(true);
  });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('skips the second check of a folder until its lock file changes', async () => {
    let stamp = 'a';
    const f = fake({ code: 0, out: '' }, '0.4.1');
    const deps = mk({ stamp: () => stamp, exists: has('pnpm-lock.yaml', '.bin/catalyst', 'node_modules/@xerilium/catalyst/package.json') });
    const checks = () => f.calls.filter((c) => c.args.includes('--version')).length;
    await deps.ensure('/w', 'o/r', f.exec, {});
    await deps.ensure('/w', 'o/r', f.exec, {});
    expect(checks()).toBe(1);
    stamp = 'b';
    await deps.ensure('/w', 'o/r', f.exec, {});
    expect(checks()).toBe(2);
  });
});

describe('the Catalyst repo itself', () => {
  const mk = () => createDeps({ own: () => ({ version: '0.4.2-dev', bin: './launchers/catalyst.js' }), exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('launchers/catalyst.js'), platform: 'darwin', stamp: () => 's' });
  const run = (o: { build?: { code: number; out: string }; version?: string; help?: string } = {}) => {
    const calls: string[] = [];
    const exec: DepsExec = async (c, a) => {
      calls.push([c, ...a].join(' '));
      if (c === 'node') return a.includes('--version') ? { code: 0, out: o.version ?? '0.4.2' } : { code: 0, out: o.help ?? 'Commands:\n  pr  Update a PR' };
      return a[0] === 'build' ? (o.build ?? { code: 0, out: '' }) : { code: 0, out: '' };
    };
    return { exec, calls };
  };
  // @req FR:reactor/sweep-driver/status.deps.self
  it('installs, builds, and runs its own built command, after it checks the version and the command', async () => {
    const f = run();
    const r = await mk().ensure('/c', 'o/c', f.exec, {}, undefined, 'pr');
    expect(f.calls).toEqual(['pnpm install --ignore-scripts', 'pnpm build', 'node /c/launchers/catalyst.js --version', 'node /c/launchers/catalyst.js --help']);
    expect(r.ok && r.cmd(['pr', '5'])).toEqual(['node', ['/c/launchers/catalyst.js', 'pr', '5']]);
  });
  // @req FR:reactor/sweep-driver/status.deps.self
  it('fails with the cause of a build that fails, as a build failure and not as a missing install', async () => {
    const r = await mk().ensure('/c', 'o/c', run({ build: { code: 1, out: 'error TS2322: Type string is not assignable to number\n' } }).exec, {});
    expect(r).toMatchObject({ ok: false, catalyst: 'build', error: 'Catalyst could not build itself in o/c. Reactor did not run.', details: expect.stringContaining('TS2322') });
    const v = await mk().ensure('/d', 'o/c', run({ version: '0.1.0' }).exec, {});
    expect(v).toMatchObject({ ok: false, catalyst: 'build', error: expect.stringContaining('printed 0.1.0 and not 0.4.2-dev') });
  });
});

describe('a Catalyst worktree made again at the same path', () => {
  // @req FR:reactor/sweep-driver/status.deps.self.fresh
  it('is built again when its build is gone', async () => {
    let dist = false;
    const calls: string[] = [];
    const deps = createDeps({ own: () => ({ version: '0.4.2', bin: './launchers/catalyst.js' }), exists: (p) => (p.endsWith('dist') ? dist : p.endsWith('launchers/catalyst.js')), platform: 'darwin', stamp: () => 's' });
    const exec: DepsExec = async (c, a) => { calls.push(a.at(-1)!); if (a.at(-1) === 'build') dist = true; return { code: 0, out: c === 'node' ? '0.4.2' : '' }; };
    await deps.ensure('/c', 'o/c', exec, {});
    await deps.ensure('/c', 'o/c', exec, {});
    expect(calls.filter((x) => x === 'build')).toHaveLength(1);
    dist = false;
    await deps.ensure('/c', 'o/c', exec, {});
    expect(calls.filter((x) => x === 'build')).toHaveLength(2);
  });
});

describe('registry token of an install', () => {
  const exec = (calls: string[]) => async (c: string, a: string[]) => { calls.push([c, ...a].join(' ')); return { code: 0, out: 'tok123\n' }; };
  const rcVar = (f: string) => (f.endsWith('.npmrc') ? '@o:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n' : undefined);
  // @req FR:reactor/sweep-driver/status.deps.registry
  it('sets the variable that the .npmrc names for the install only, and only for the GitHub registry', async () => {
    const { registryEnv } = await import('../src/host/driver/deps');
    const calls: string[] = [];
    const r = await registryEnv('/w', { PATH: 'x' }, exec(calls), rcVar, undefined, true);
    expect(r.env.NODE_AUTH_TOKEN).toBe('tok123');
    expect(calls).toEqual(['gh auth token']);
    // Another registry, a token line of its own, a variable that is set, or a failed read leave the environment as it is.
    expect((await registryEnv('/w', { PATH: 'x' }, exec([]), () => '//registry.example.com/:_authToken=${NODE_AUTH_TOKEN}')).env).toEqual({ PATH: 'x' });
    expect((await registryEnv('/w', { PATH: 'x' }, exec([]), () => '//npm.pkg.github.com/:_authToken=abc')).env).toEqual({ PATH: 'x' });
    // The sign-in goes only to a PR the owner wrote, and only to a variable npm reads for a token. @req FR:reactor/sweep-driver/status.deps.token.owner
    const spy: string[] = [];
    expect((await registryEnv('/w', { PATH: 'x' }, exec(spy), rcVar)).env).toEqual({ PATH: 'x' });
    expect(spy).toEqual([]);
    expect((await registryEnv('/w', { PATH: 'x' }, exec(spy), () => '@o:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${EVIL_VAR}\n', undefined, true)).env).toEqual({ PATH: 'x' });
    expect(spy).toEqual([]);
    expect((await registryEnv('/w', { NODE_AUTH_TOKEN: 'own' }, exec([]), rcVar)).env.NODE_AUTH_TOKEN).toBe('own');
    expect((await registryEnv('/w', { PATH: 'x' }, async () => ({ code: 1, out: '' }), rcVar)).env).toEqual({ PATH: 'x' });
    expect((await registryEnv('/w', { PATH: 'x' }, async () => { throw new Error('no gh'); }, rcVar)).env).toEqual({ PATH: 'x' });
  });
  // @req FR:reactor/sweep-driver/status.deps.registry
  it('writes a temp user config for the registry host when the repo names it with no token line, and removes it after', async () => {
    const { registryEnv } = await import('../src/host/driver/deps');
    const written: string[] = []; const removed: string[] = [];
    const files = { write: (c: string) => { written.push(c); return '/tmp/reactor-npm-x/npmrc'; }, remove: (f: string) => { removed.push(f); } };
    const r = await registryEnv('/w', { PATH: 'x' }, exec([]), () => '@o:registry=https://npm.pkg.github.com\n', files, true);
    expect(r.env).toEqual({ PATH: 'x', NPM_CONFIG_USERCONFIG: '/tmp/reactor-npm-x/npmrc' });
    expect(JSON.stringify(r.env)).not.toContain('tok123');
    expect(written).toEqual(['//npm.pkg.github.com/:_authToken=tok123\n']);
    r.done();
    expect(removed).toEqual(['/tmp/reactor-npm-x/npmrc']);
  });
});

describe('temp user config on disk', () => {
  // @req FR:reactor/sweep-driver/status.deps.registry
  it('is mode 0600 while the install runs and gone after', async () => {
    const { registryEnv } = await import('../src/host/driver/deps');
    const { statSync, existsSync } = await import('node:fs');
    const r = await registryEnv('/w', {}, async () => ({ code: 0, out: 'tok\n' }), () => '@o:registry=https://npm.pkg.github.com\n', undefined, true);
    const f = r.env.NPM_CONFIG_USERCONFIG!;
    if (process.platform !== 'win32') expect(statSync(f).mode & 0o777).toBe(0o600);
    r.done();
    expect(existsSync(f)).toBe(false);
  });
});

describe('installs of one repo', () => {
  const mk = () => createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('.bin/catalyst'), platform: 'darwin', version: () => '1.0.0', stamp: () => 's' });
  /** An exec whose install waits until the test lets it end, and counts the installs that run at once. */
  const gate = () => {
    const live = new Map<string, number>(); const peak = new Map<string, number>(); const open: (() => void)[] = [];
    const exec: DepsExec = async (_c, args, o) => {
      if (args.includes('--version')) return { code: 0, out: '1.0.0' };
      const repo = o.cwd.split('/')[1]!;
      live.set(repo, (live.get(repo) ?? 0) + 1); peak.set(repo, Math.max(peak.get(repo) ?? 0, live.get(repo)!));
      await new Promise<void>((res) => open.push(res));
      live.set(repo, live.get(repo)! - 1);
      return { code: 0, out: '' };
    };
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    return { exec, peak, open, flush };
  };
  // @req FR:reactor/sweep-driver/status.deps.serial
  it('runs one install at a time for a repo, so the first fills the shared store, and runs the installs of other repos together', async () => {
    const g = gate(); const deps = mk();
    const a1 = deps.ensure('/a1/x', 'o/a', g.exec, {}); const a2 = deps.ensure('/a2/x', 'o/a', g.exec, {}); const a3 = deps.ensure('/a3/x', 'o/a', g.exec, {});
    const b1 = deps.ensure('/b1/x', 'o/b', g.exec, {});
    await g.flush();
    // One install of o/a and one of o/b are live; the two others of o/a wait.
    expect(g.open).toHaveLength(2);
    while (g.open.length) { g.open.shift()!(); await g.flush(); }
    const all = await Promise.all([a1, a2, a3, b1]);
    expect(all.every((r) => r.ok)).toBe(true);
    expect([...g.peak.values()].every((n) => n === 1)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/status.deps.serial
  it('lets the next install of the repo start after a failed one, and stops waiting when the run is cancelled', async () => {
    const deps = mk(); const calls: string[] = [];
    const bad: DepsExec = async (_c, args, o) => { if (!args.includes('--version')) calls.push(o.cwd); return args.includes('--version') ? { code: 0, out: '1.0.0' } : { code: 1, out: 'npm error code ENOSPC' }; };
    const [r1, r2] = await Promise.all([deps.ensure('/f1/x', 'o/f', bad, {}), deps.ensure('/f2/x', 'o/f', bad, {})]);
    expect(r1.ok || r2.ok).toBe(false);
    expect(calls).toEqual(['/f1/x', '/f2/x']);
    const g = gate(); const ac = new AbortController();
    const first = deps.ensure('/c1/x', 'o/c', g.exec, {});
    const second = deps.ensure('/c2/x', 'o/c', g.exec, {}, ac.signal);
    await g.flush();
    ac.abort();
    const s = await second;
    expect(s.ok).toBe(false);
    g.open.shift()!();
    await first;
  });
});

describe('where the catalyst bin comes from', () => {
  const bin = '/w/node_modules/.bin/catalyst';
  const wrapper = (text: string | undefined, resolved = bin) => binIdentity(bin, 'darwin', () => resolved, () => text);
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('is the package when the bin resolves into node_modules/@xerilium/catalyst, as an npm symlink does', () => {
    expect(binIdentity(bin, 'darwin', () => '/w/node_modules/@xerilium/catalyst/bin/catalyst.js')).toMatchObject({ ours: true });
    expect(binIdentity(bin, 'darwin', () => '/w/node_modules/.pnpm/@xerilium+catalyst@0.4.2/node_modules/@xerilium/catalyst/bin/catalyst.js')).toMatchObject({ ours: true });
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('is the package when the wrapper script names it: pnpm, yarn classic and berry, bun, and a Windows shim', () => {
    const pnpm = '#!/bin/sh\nbasedir=$(dirname "$(echo "$0" | sed -e \'s,\\\\,/,g\')")\nexec node "$basedir/../.pnpm/@xerilium+catalyst@0.4.2/node_modules/@xerilium/catalyst/bin/catalyst.js" "$@"\n';
    expect(wrapper(pnpm)).toMatchObject({ ours: true });
    expect(wrapper('#!/usr/bin/env node\nrequire("/w/node_modules/@xerilium/catalyst/bin/catalyst.js")')).toMatchObject({ ours: true });
    expect(wrapper('#!/bin/sh\nexec "/w/.yarn/unplugged/@xerilium-catalyst-npm-0.4.2/node_modules/@xerilium/catalyst/bin/catalyst.js" "$@"')).toMatchObject({ ours: true });
    expect(wrapper('#!/usr/bin/env bun\nimport "../@xerilium/catalyst/bin/catalyst.js"')).toMatchObject({ ours: true });
    expect(binIdentity('C:\\w\\node_modules\\.bin\\catalyst.cmd', 'win32', (p) => p, () => 'node "%~dp0\\..\\@xerilium\\catalyst\\bin\\catalyst.js" %*')).toMatchObject({ ours: true });
  });
  /** @req FR:reactor/sweep-driver/status.deps.identity */
  it('is another package only when the bin clearly comes from one, and unknown when it shows nothing', () => {
    expect(binIdentity(bin, 'darwin', () => '/w/node_modules/other/bin.js')).toMatchObject({ ours: false, at: '/w/node_modules/other/bin.js' });
    expect(wrapper('#!/bin/sh\nexec node "$basedir/../.pnpm/other@1.0.0/node_modules/other/cli.js" "$@"')).toMatchObject({ ours: false });
    expect(binIdentity('C:\\w\\node_modules\\.bin\\catalyst.cmd', 'win32', (p) => p, () => 'node "%~dp0\\..\\other\\cli.js" %*')).toMatchObject({ ours: undefined });
    expect(wrapper(undefined)).toMatchObject({ ours: undefined });
    expect(wrapper('#!/bin/sh\necho hi')).toMatchObject({ ours: undefined });
    expect(binIdentity(bin, 'darwin', () => { throw new Error('ENOENT'); }, () => undefined)).toEqual({ ours: undefined });
  });
});

describe('a 404 of the GitHub registry', () => {
  const rc = (f: string) => (f.endsWith('.npmrc') ? '@o:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n' : undefined);
  const gone = ' ERR_PNPM_FETCH_404  GET https://npm.pkg.github.com/download/@o/catalog/2.0.0/71f4: Not Found - 404';
  const run = async (view: { code: number; out: string }, trusted: boolean) => {
    const calls: { line: string; token: string | undefined }[] = [];
    const exec = async (c: string, a: string[], o: { env: NodeJS.ProcessEnv }) => {
      calls.push({ line: [c, ...a].join(' '), token: o.env.NODE_AUTH_TOKEN });
      if (c === 'gh') return { code: 0, out: 'tok123\n' };
      return a[0] === 'view' ? view : { code: 1, out: gone };
    };
    const deps = createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml'), read: rc });
    const r = await deps.ensure('/w', 'o/r', exec as never, {}, undefined, 'pr', trusted);
    return { r, calls };
  };
  // @req FR:reactor/sweep-driver/cause
  it('says the PR pins a version the registry does not have, when the package reads and the version is not there', async () => {
    const { r, calls } = await run({ code: 0, out: '["0.1.1"]' }, true);
    expect(r).toMatchObject({ ok: false, error: 'The PR pins @o/catalog 2.0.0, which the registry does not have.' });
    const view = calls.find((c) => c.line.startsWith('npm view'))!;
    expect(view.token).toBe('tok123');
    expect(calls.every((c) => !c.line.includes('tok123'))).toBe(true);
  });
  // @req FR:reactor/sweep-driver/cause
  it('says access is denied only when GitHub refuses the read', async () => {
    const { r } = await run({ code: 1, out: 'npm error code E403\nnpm error 403 Forbidden' }, true);
    expect(r).toMatchObject({ error: 'The package registry npm.pkg.github.com denied access to @o/catalog 2.0.0.' });
  });
  // @req FR:reactor/sweep-driver/status.deps.token.owner
  it('claims neither, and reads nothing with the sign-in, for a PR that may not use it', async () => {
    const { r, calls } = await run({ code: 0, out: '["0.1.1"]' }, false);
    expect(r).toMatchObject({ error: 'The package @o/catalog 2.0.0 is missing from npm.pkg.github.com, or access to it is denied.' });
    expect(calls.some((c) => c.line.startsWith('gh') || c.line.startsWith('npm view'))).toBe(false);
  });
});
