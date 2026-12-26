import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pty, SpawnPty } from '../src/host/driver/executor-cloud-setup';
import { INSTALL_TABLE, createSetup, createSetupRoutes, freshPath, isOfficial, parseRegPath, terminalLine, type SetupDeps } from '../src/host/setup';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';
import { afterEach } from 'vitest';

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

/** A scripted machine: which tools exist, which are signed in, and every command asked. Nothing real starts. */
function rig(o: { /** Files that exist off the PATH. */ offPath?: string[]; platform?: NodeJS.Platform; tools?: string[]; ghAuth?: boolean; claudeAuth?: boolean; net?: boolean; pty?: boolean; token?: string; repos?: string[]; paths?: () => Promise<string> } = {}) {
  const have = new Set(o.tools ?? []);
  const state = { ghAuth: o.ghAuth ?? false, claudeAuth: o.claudeAuth ?? false, net: o.net ?? true };
  const ran: string[] = [];
  const spawned: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const opened: string[] = [];
  const ticks: (() => void)[] = [];
  const typed: string[] = [];
  let exit: () => void = () => undefined;
  let data: (d: string) => void = () => undefined;
  let asked = 0;
  let killed = 0;
  let restarted = 0;
  const pty: SpawnPty = (cmd, args, opts) => {
    spawned.push({ cmd, args, env: opts.env });
    const p: Pty = { onData: (fn) => { data = fn; }, onExit: (fn) => { exit = fn; }, write: (d) => { typed.push(d); }, resize: () => undefined, kill: () => { killed++; } };
    return p;
  };
  const dir = mkdtempSync(join(tmpdir(), 'reactor-setup-'));
  const file = join(dir, 'setup.json');
  const env: NodeJS.ProcessEnv = { PATH: '/bin', ...(o.token ? { GITHUB_TOKEN: o.token } : {}) };
  const deps: SetupDeps = {
    env, platform: o.platform ?? 'darwin', file,
    run: async (cmd, args) => {
      ran.push([cmd, ...args].join(' '));
      if (!have.has(cmd)) return { code: 1, out: '' };
      if (cmd === 'gh' && args[0] === 'auth') return { code: state.ghAuth ? 0 : 1, out: '' };
      return { code: 0, out: `${cmd} 1.0.0\n` };
    },
    preflight: async () => ({ checks: [{ id: 'claude', ok: have.has('claude'), reason: '' }, { id: 'auth', ok: have.has('claude') && state.claudeAuth, reason: '', signIn: 'none' }], ...(have.has('claude') ? { version: 'claude 2.0.0' } : {}) }),
    ...(o.pty === false ? {} : { pty }),
    openApp: async (text) => { opened.push(text); return true; },
    path: o.paths ?? (async () => '/bin'),
    exists: (p) => !!o.offPath?.includes(p),
    restart: () => { restarted++; },
    reach: async () => { asked++; return state.net; },
    catalystRepos: async () => o.repos,
    every: (fn) => { ticks.push(fn); return () => { const i = ticks.indexOf(fn); if (i >= 0) ticks.splice(i, 1); }; },
    now: () => new Date('2026-12-23T10:00:00Z'),
  };
  return { setup: createSetup(deps), out: (d: string) => data(d), asked: () => asked, have, state, ran, spawned, opened, ticks, typed, file, env, exit: () => exit(), killed: () => killed, restarted: () => restarted, tick: () => { for (const t of [...ticks]) t(); } };
}
const item = async (r: ReturnType<typeof rig>, id: string) => (await r.setup.get()).items.find((i) => i.id === id)!;

describe('setup detection', () => {
  // @req FR:reactor/setup/first.detect.items
  it('lists the seven items in the order of the dialog', async () => {
    const v = await rig().setup.get();
    expect(v.items.map((i) => i.id)).toEqual(['git', 'node', 'gh', 'claude', 'github-auth', 'claude-auth', 'catalyst']);
  });
  // @req FR:reactor/setup/first.detect
  it('runs only version and status commands, with no install', async () => {
    const r = rig({ tools: ['git', 'node', 'npx', 'gh', 'claude'] });
    await r.setup.get();
    expect(r.ran.every((c) => /--version$|^gh auth status$/.test(c))).toBe(true);
    expect(r.spawned).toEqual([]);
  });
  // @req FR:reactor/setup/first.detect.items
  it('marks a found tool ready with its version, and a missing one missing', async () => {
    const r = rig({ tools: ['git', 'node', 'npx'] });
    expect(await item(r, 'git')).toMatchObject({ state: 'ready', actual: 'ready', version: 'git 1.0.0' });
    expect(await item(r, 'gh')).toMatchObject({ state: 'missing', reason: 'GitHub CLI is not installed.' });
  });
  // @req FR:reactor/setup/first.detect.items
  it('needs npx as well as node', async () => {
    expect(await item(rig({ tools: ['node'] }), 'node')).toMatchObject({ state: 'missing' });
  });
  // @req FR:reactor/setup/first.detect.reuse
  it('takes the claude and claude-auth answers from the preflight', async () => {
    const r = rig({ tools: ['claude'], claudeAuth: true });
    expect(await item(r, 'claude')).toMatchObject({ state: 'ready', version: 'claude 2.0.0' });
    expect(await item(r, 'claude-auth')).toMatchObject({ state: 'ready' });
    expect(r.ran.some((c) => c.startsWith('claude'))).toBe(false);
  });
  // @req FR:reactor/setup/signin.token
  it('counts GITHUB_TOKEN as a ready GitHub sign-in and names the source', async () => {
    const r = rig({ token: 'secret' });
    const g = await item(r, 'github-auth');
    expect(g).toMatchObject({ state: 'ready', via: 'GITHUB_TOKEN' });
    expect(JSON.stringify(await r.setup.get())).not.toContain('secret');
  });
  // @req FR:reactor/setup/walk.dialog.order
  it('holds a row until the row it needs is ready, and names that row', async () => {
    const r = rig({ tools: [] });
    expect(await item(r, 'github-auth')).toMatchObject({ state: 'blocked', hold: 'gh', reason: 'Finish GitHub CLI first.' });
    expect(await item(r, 'claude-auth')).toMatchObject({ state: 'blocked', hold: 'claude' });
  });
  // @req FR:reactor/setup/platform.windows.git
  it('holds Claude Code behind Git on Windows only', async () => {
    expect(await item(rig({ platform: 'win32', tools: ['winget'] }), 'claude')).toMatchObject({ state: 'blocked', hold: 'git' });
    expect(await item(rig({ platform: 'darwin', tools: ['brew'] }), 'claude')).toMatchObject({ state: 'missing' });
  });
  // @req FR:reactor/setup/install.catalyst.can
  it('reads Catalyst repos only when git, node, gh, and the GitHub sign-in are ready', async () => {
    const blocked = rig({ tools: ['git'], repos: ['a/b'] });
    expect(await item(blocked, 'catalyst')).toMatchObject({ state: 'blocked' });
    const ok = rig({ tools: ['git', 'node', 'npx', 'gh'], ghAuth: true, repos: ['a/b', 'a/c'] });
    expect(await item(ok, 'catalyst')).toMatchObject({ state: 'missing', repos: ['a/b', 'a/c'] });
    expect(await item(rig({ tools: ['git', 'node', 'npx', 'gh'], ghAuth: true, repos: [] }), 'catalyst')).toMatchObject({ state: 'ready' });
  });
  // @req FR:reactor/setup/signin.expired
  it('shows an expired GitHub sign-in as needing sign-in', async () => {
    const r = rig({ tools: ['gh'] });
    expect(await item(r, 'github-auth')).toMatchObject({ state: 'needs-signin', reason: 'GitHub is not signed in.' });
  });
});

describe('setup path', () => {
  // @req FR:reactor/setup/first.detect.path
  it('reads the login shell path again on each call and adds usual folders when the shell fails', async () => {
    let n = 0;
    const read = async () => `/a${++n}:/bin`;
    const a = await freshPath({ env: { PATH: '/x' }, platform: 'darwin', read, home: '/h' });
    const b = await freshPath({ env: { PATH: '/x' }, platform: 'darwin', read, home: '/h' });
    expect(a.split(':')).toEqual(['/a1', '/bin', '/x']);
    expect(b.split(':')[0]).toBe('/a2');
    expect((await freshPath({ env: { PATH: '/x' }, platform: 'darwin', read: async () => undefined, home: '/h' })).split(':')).toContain('/opt/homebrew/bin');
  });
  // @req FR:reactor/setup/platform.windows.path
  it('reads the machine and user path of the registry on Windows and expands variables', async () => {
    const out = (v: string) => `\nHKEY\\x\n    Path    REG_EXPAND_SZ    ${v}\n`;
    const reg = async (k: string) => (k.startsWith('HKLM') ? out('C:\\Windows;C:\\Git\\cmd') : out('%USERPROFILE%\\bin'));
    const p = await freshPath({ env: { Path: 'C:\\old', USERPROFILE: 'C:\\U' }, platform: 'win32', reg });
    expect(p.split(';')).toEqual(['C:\\Windows', 'C:\\Git\\cmd', 'C:\\U\\bin', 'C:\\old']);
    expect(parseRegPath('no value here', {})).toEqual([]);
  });
  // @req FR:reactor/setup/platform.windows.path
  it('finds a tool installed after the last check with no restart, because Retry reads the path again', async () => {
    const r = rig({ tools: ['git', 'node', 'npx'] });
    expect((await item(r, 'gh')).state).toBe('missing');
    r.have.add('gh');
    expect((await r.setup.recheck()).items.find((i) => i.id === 'gh')!.state).toBe('ready');
  });
  // @req FR:reactor/setup/platform.windows.path
  it('sets the path of the process from the fresh read', async () => {
    const r = rig({ paths: async () => '/fresh' });
    await r.setup.get();
    expect(r.env.PATH).toBe('/fresh');
  });
});

describe('setup install', () => {
  // @req FR:reactor/setup/install.official.table
  // @req FR:reactor/setup/platform.windows
  it.each([
    ['darwin', 'git', 'xcode-select --install'], ['darwin', 'gh', 'brew install gh'], ['darwin', 'node', 'brew install node'], ['darwin', 'claude', 'brew install --cask claude-code'],
    ['win32', 'git', 'winget install --id Git.Git -e'], ['win32', 'gh', 'winget install --id GitHub.cli -e'], ['win32', 'node', 'winget install --id OpenJS.NodeJS.LTS -e'], ['win32', 'claude', 'winget install --id Anthropic.ClaudeCode -e'],
  ] as const)('shows the exact %s command for %s', async (platform, id, command) => {
    const r = rig({ platform, tools: ['brew', 'winget', 'git', 'node', 'npx'].filter((t) => !(t === id || (id === 'node' && t === 'npx'))) });
    expect((await item(r, id)).install).toMatchObject({ command });
    expect(Object.values(INSTALL_TABLE[platform]).map((c) => [c!.cmd, ...c!.args].join(' '))).toContain(command);
  });
  // @req FR:reactor/setup/install.official.table
  // @req FR:reactor/setup/install.official.nopipe
  it('refuses any command outside the table and any piped script', () => {
    expect(isOfficial('darwin', 'brew', ['install', 'gh'])).toBe(true);
    expect(isOfficial('darwin', 'brew', ['install', 'gh', 'extra'])).toBe(false);
    expect(isOfficial('darwin', 'sh', ['-c', 'curl https://x | bash'])).toBe(false);
    expect(isOfficial('darwin', 'winget', ['install', '--id', 'Git.Git', '-e'])).toBe(false);
    expect(isOfficial('linux', 'brew', ['install', 'gh'])).toBe(false);
  });
  // @req NFR:reactor/setup/safe
  it('runs no install until the click, and one click starts one install in the terminal', async () => {
    const r = rig({ tools: ['brew'] });
    await r.setup.get();
    expect(r.spawned).toEqual([]);
    await r.setup.install('gh');
    expect(r.spawned.map((s) => [s.cmd, ...s.args].join(' '))).toEqual(['brew install gh']);
  });
  // @req FR:reactor/setup/install.confirm.one
  it('has no install-all route and refuses an unknown item or command id', async () => {
    const r = rig({ tools: ['brew'] });
    await expect(r.setup.install('all')).rejects.toMatchObject({ status: 400 });
    await expect(r.setup.install('gh', 'curl')).rejects.toMatchObject({ status: 400 });
    expect(r.spawned).toEqual([]);
  });
  // @req FR:reactor/setup/install.official.nobrew
  it('offers the Homebrew page and refuses the install while Homebrew is missing', async () => {
    const r = rig({ tools: [] });
    expect((await item(r, 'gh')).install).toMatchObject({ channelMissing: 'brew', page: 'https://brew.sh' });
    await expect(r.setup.install('gh')).rejects.toMatchObject({ status: 409 });
    expect(r.spawned).toEqual([]);
  });
  // @req FR:reactor/setup/platform.windows.winget
  it('offers the vendor page while winget is missing on Windows', async () => {
    const r = rig({ platform: 'win32', tools: [] });
    expect((await item(r, 'git')).install).toMatchObject({ channelMissing: 'winget', page: 'https://git-scm.com/downloads' });
    await expect(r.setup.install('git')).rejects.toMatchObject({ status: 409 });
  });
  // @req FR:reactor/setup/install.official.npm
  it('offers npm for Claude Code only when Node is ready', async () => {
    const no = rig({ tools: ['brew'] });
    await expect(no.setup.install('claude', 'npm')).rejects.toMatchObject({ status: 409 });
    const ok = rig({ tools: ['node', 'npx'] });
    await ok.setup.install('claude', 'npm');
    expect(ok.spawned.map((s) => [s.cmd, ...s.args].join(' '))).toEqual(['npm install -g @anthropic-ai/claude-code']);
    await expect(rig({ tools: ['node', 'npx'] }).setup.install('gh', 'npm')).rejects.toMatchObject({ status: 400 });
  });
  // @req FR:reactor/setup/install.verify
  it('shows ready only when the tool answers its version command after the install', async () => {
    const r = rig({ tools: ['brew'] });
    await r.setup.install('gh');
    expect((await item(r, 'gh')).state).toBe('missing');
    r.have.add('gh');
    r.tick();
    await flush();
    const g = await item(r, 'gh');
    expect(g).toMatchObject({ state: 'ready' });
    expect(g.session).toBeUndefined();
    expect(r.killed()).toBe(1);
  });
  // @req FR:reactor/setup/install.verify.fail
  it('keeps the row open with a one-line cause when the command ends and the tool is still missing', async () => {
    const r = rig({ tools: ['brew'] });
    await r.setup.install('gh');
    r.exit();
    await flush();
    const g = await item(r, 'gh');
    expect(g.state).toBe('missing');
    expect(g.session?.failed).toMatch(/did not finish/);
    await r.setup.install('gh');
    expect(r.spawned).toHaveLength(2);
  });
  // @req FR:reactor/setup/install.verify.path
  it('marks an item restart when its install ended and the tool sits in a known folder off the PATH, and restarts on request', async () => {
    const r = rig({ tools: ['brew'], offPath: ['/opt/homebrew/bin/gh'] });
    await r.setup.install('gh');
    r.exit();
    await flush();
    const g = await item(r, 'gh');
    expect(g).toMatchObject({ state: 'missing', restart: true });
    expect(g.session).toBeUndefined();
    expect(r.setup.restart()).toBe(true);
    expect(r.restarted()).toBe(1);
  });
  // @req FR:reactor/setup/install.terminal.fallback
  // @req FR:reactor/setup/platform.linux
  it('opens the terminal app with the command when the pseudo terminal cannot load', async () => {
    const r = rig({ tools: ['brew'], pty: false });
    await r.setup.install('gh');
    expect(r.opened).toEqual(['brew install gh']);
    expect((await item(r, 'gh')).session).toMatchObject({ terminal: 'app', command: 'brew install gh' });
    expect(terminalLine('darwin', 'brew install gh')?.cmd).toBe('osascript');
    expect(terminalLine('win32', 'winget install --id Git.Git -e')?.cmd).toBe('cmd.exe');
    expect(terminalLine('linux', 'x')).toBeUndefined();
  });
  // @req FR:reactor/setup/install.terminal.admin
  it('never passes a token to the terminal, and sends only the keys the owner types', async () => {
    const r = rig({ tools: ['brew'], token: 'secret' });
    await r.setup.install('gh');
    expect(r.spawned[0]!.env.GITHUB_TOKEN).toBeUndefined();
    expect(r.setup.input('gh', 'pw\n')).toBe(true);
    expect(r.typed).toEqual(['pw\n']);
  });
});

describe('setup sign-in', () => {
  const ready = { tools: ['git', 'node', 'npx', 'gh', 'claude'] };
  // @req FR:reactor/setup/signin.start
  it('starts gh auth login --web and claude auth login in the terminal, each on one click', async () => {
    const r = rig(ready);
    await r.setup.signin('github-auth');
    await r.setup.signin('claude-auth');
    expect(r.spawned.map((s) => [s.cmd, ...s.args].join(' '))).toEqual(['gh auth login --web', 'claude auth login']);
  });
  // @req FR:reactor/setup/signin.start
  it('refuses a sign-in for an item that has none, or while its tool is missing', async () => {
    await expect(rig(ready).setup.signin('git')).rejects.toMatchObject({ status: 400 });
    await expect(rig().setup.signin('github-auth')).rejects.toMatchObject({ status: 409 });
  });
  // @req FR:reactor/setup/signin.detect
  it('checks the status every 2 seconds, ends the terminal when it shows, and shows a green check', async () => {
    const r = rig(ready);
    await r.setup.signin('github-auth');
    r.tick(); await flush();
    expect((await item(r, 'github-auth')).state).toBe('needs-signin');
    r.state.ghAuth = true;
    r.tick(); await flush();
    expect((await item(r, 'github-auth')).state).toBe('ready');
    expect(r.killed()).toBe(1);
    expect(r.ticks).toHaveLength(0);
  });
  // @req FR:reactor/setup/signin.cancel
  it('ends the terminal on Cancel and keeps the row open with no error', async () => {
    const r = rig(ready);
    await r.setup.signin('github-auth');
    r.setup.stop('github-auth');
    await flush();
    const g = await item(r, 'github-auth');
    expect(g).toMatchObject({ state: 'needs-signin' });
    expect(g.session).toBeUndefined();
    expect(r.killed()).toBe(1);
  });
  // @req FR:reactor/setup/first.private
  // @req FR:reactor/setup/signin.private
  it('streams the terminal to the screen only: it never keeps or returns the one-time code', async () => {
    const r = rig(ready);
    const seen: string[] = [];
    r.setup.subscribe('github-auth', (e) => { if (e.type === 'out') seen.push(e.data); });
    await r.setup.signin('github-auth');
    r.out('one-time code: ABCD-1234');
    expect(seen.join('')).toContain('ABCD-1234');
    expect(JSON.stringify(await r.setup.get())).not.toContain('ABCD-1234');
    expect(readFileSync(r.file, 'utf8')).not.toContain('ABCD-1234');
  });
  // @req FR:reactor/setup/offline.cannot
  // @req FR:reactor/setup/offline.local
  // @req FR:reactor/setup/offline.detect
  it('holds each install and sign-in while offline, and still detects the tools', async () => {
    const r = rig({ ...ready, net: false });
    const v = await r.setup.get();
    expect(v.offline).toBe(true);
    expect(v.items.find((i) => i.id === 'git')!.state).toBe('ready');
    expect(v.items.find((i) => i.id === 'github-auth')).toMatchObject({ state: 'blocked', hold: 'offline', reason: 'Reactor cannot reach the internet. Installs and sign-ins need it.' });
    await expect(r.setup.signin('github-auth')).rejects.toMatchObject({ status: 409 });
    r.state.net = true;
    expect((await r.setup.recheck()).offline).toBe(false);
  });
  // @req FR:reactor/setup/first.detect.fast
  it('does not probe the network when every item is ready', async () => {
    const r = rig({ ...ready, ghAuth: true, claudeAuth: true });
    expect((await r.setup.get()).offline).toBe(false);
    expect(r.asked()).toBe(0);
  });
});

describe('setup skip and state', () => {
  // @req FR:reactor/setup/skip.action
  it('marks a row skipped on one call, keeps the real state, and unskip brings it back', async () => {
    const r = rig({ tools: [] });
    const s = await r.setup.skip('gh');
    expect(s.items.find((i) => i.id === 'gh')).toMatchObject({ state: 'skipped', actual: 'missing', skipped: true });
    expect((await r.setup.unskip('gh')).items.find((i) => i.id === 'gh')).toMatchObject({ state: 'missing', skipped: false });
  });
  // @req FR:reactor/setup/skip.undo
  it('reports the real state of a skipped tool that is installed later', async () => {
    const r = rig({ tools: [] });
    await r.setup.skip('git');
    r.have.add('git');
    expect((await item(r, 'git'))).toMatchObject({ state: 'ready', skipped: true });
  });
  // @req FR:reactor/setup/skip.gate
  it('never turns a required check green because of a skip', async () => {
    const r = rig({ tools: [] });
    await r.setup.skip('claude');
    expect((await item(r, 'claude')).actual).toBe('missing');
  });
  // @req FR:reactor/setup/first.resume
  it('keeps the skips, the step, and the time of the last full pass across a restart, and nothing else', async () => {
    const r = rig({ tools: [] });
    await r.setup.skip('gh');
    r.setup.step('claude');
    const saved = JSON.parse(readFileSync(r.file, 'utf8'));
    expect(saved).toEqual({ skipped: ['gh'], step: 'claude' });
    const again = createSetup({ env: {}, platform: 'darwin', file: r.file, run: async () => ({ code: 1, out: '' }), preflight: async () => ({ checks: [] }), path: async () => '/bin', reach: async () => true });
    const v = await again.get();
    expect(v.step).toBe('claude');
    expect(v.items.find((i) => i.id === 'gh')!.skipped).toBe(true);
  });
  // @req FR:reactor/setup/first.resume.live
  it('does not trust a kept ready: a skipped or saved state never makes a green check', async () => {
    const r = rig({ tools: [] });
    writeFileSync(r.file, JSON.stringify({ skipped: [], lastPass: '2026-01-01T00:00:00.000Z' }));
    expect((await item(r, 'git')).state).toBe('missing');
  });
  // @req FR:reactor/setup/first.resume
  it('stamps the last full pass when every item is ready or skipped', async () => {
    const r = rig({ tools: ['git', 'node', 'npx', 'gh', 'claude'], ghAuth: true, claudeAuth: true });
    const v = await r.setup.get();
    expect(v).toMatchObject({ done: true, ready: 7, lastPass: '2026-12-23T10:00:00.000Z' });
  });
  // @req FR:reactor/setup/first.resume
  it('starts from clean state on a fresh install', async () => {
    const v = await rig().setup.get();
    expect(v.step).toBeUndefined();
    expect(v.lastPass).toBeUndefined();
    expect(v.items.every((i) => !i.skipped)).toBe(true);
  });
  // @req FR:reactor/setup/first.@http
  it('refuses an item it does not know', async () => {
    await expect(rig().setup.skip('rm')).rejects.toMatchObject({ status: 400 });
  });
});

describe('setup repo options', () => {
  // @req FR:reactor/setup/wizard.repos.keep
  it('keeps the choice of each option across a restart, and refuses an unknown option or choice', async () => {
    const r = rig();
    expect((await r.setup.get()).options).toEqual({});
    const v = await r.setup.option('autopilot', 'chosen');
    expect(v.options).toEqual({ autopilot: 'chosen' });
    await r.setup.option('cloud', 'skipped');
    const again = createSetup({ env: {}, platform: 'darwin', file: r.file, run: async () => ({ code: 1, out: '' }), preflight: async () => ({ checks: [] }), path: async () => '/bin', reach: async () => true });
    expect((await again.get()).options).toEqual({ autopilot: 'chosen', cloud: 'skipped' });
    await expect(r.setup.option('nope', 'chosen')).rejects.toMatchObject({ status: 400 });
    await expect(r.setup.option('cloud', 'maybe')).rejects.toMatchObject({ status: 400 });
  });
  // @req FR:reactor/setup/wizard.repos.keep
  it('keeps skips and options together', async () => {
    const r = rig();
    await r.setup.skip('gh');
    await r.setup.option('commands', 'chosen');
    expect(JSON.parse(readFileSync(r.file, 'utf8'))).toMatchObject({ skipped: ['gh'], options: { commands: 'chosen' } });
  });
});

describe('setup routes', () => {
  let host: RunningHost | undefined;
  afterEach(async () => { await host?.close(); host = undefined; });
  const start = async (r: ReturnType<typeof rig>) => {
    host = await startHost({ store: createStore({ read: async () => ({ v: 1, at: 't', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now }), port: 0, extras: { setup: createSetupRoutes(r.setup) } });
    return (path: string, method = 'GET', body?: unknown) => fetch(`http://127.0.0.1:${host!.port}${path}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });
  };
  // @req FR:reactor/setup/first.@http
  it('answers the state, recheck, skip, unskip, install, and sign-in on the routes of the spec', async () => {
    const r = rig({ tools: ['brew', 'git', 'node', 'npx'] });
    const f = await start(r);
    expect((await (await f('/api/setup')).json()).items).toHaveLength(7);
    expect((await f('/api/setup/recheck', 'POST')).status).toBe(200);
    expect((await (await f('/api/setup/skip', 'POST', { id: 'claude' })).json()).items.find((i: { id: string }) => i.id === 'claude').skipped).toBe(true);
    expect((await f('/api/setup/unskip', 'POST', { id: 'claude' })).status).toBe(200);
    expect((await f('/api/setup/install', 'POST', { id: 'gh' })).status).toBe(200);
    expect(r.spawned).toHaveLength(1);
    expect((await f('/api/setup/install', 'POST', { id: 'gh' })).status).toBe(409);
    expect((await f('/api/setup/signin', 'POST', { id: 'github-auth' })).status).toBe(409);
    expect((await f('/api/setup/install', 'POST', { id: 'nope' })).status).toBe(400);
    expect((await f('/api/setup/recheck')).status).toBe(405);
    expect((await f('/api/setup/stop', 'POST', { id: 'gh' })).status).toBe(200);
    expect((await f('/api/setup/option', 'POST', { id: 'cloud', choice: 'skipped' })).status).toBe(200);
    expect((await f('/api/setup/option', 'POST', { id: 'x', choice: 'skipped' })).status).toBe(400);
  });
});
