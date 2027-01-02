import { mkdirSync, mkdtempSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCloudSetup, loadPty, setupCause, terminalApp, type Pty, type SetupEvent, type SpawnPty } from '../src/host/driver/executor-cloud-setup';
import type { RepoCheck } from '../src/host/driver/executor-cloud-store';

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

/** A scripted cloud, pty, and clock: nothing real starts. */
function rig(o: { trusted?: boolean; base?: { dir: string } | { error: string }; pty?: boolean; check?: RepoCheck['state']; app?: boolean } = {}) {
  let trusted = o.trusted ?? false;
  const repos: Record<string, RepoCheck> = {};
  const ticks: (() => void)[] = [];
  const typed: string[] = [];
  const spawned: { cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }[] = [];
  let data: (d: string) => void = () => undefined;
  let exit: () => void = () => undefined;
  let killed = 0;
  const pty: SpawnPty = (cmd, args, opts) => {
    spawned.push({ cmd, args, cwd: opts.cwd, env: opts.env });
    const p: Pty = { onData: (fn) => { data = fn; }, onExit: (fn) => { exit = fn; }, write: (d) => { typed.push(d); }, resize: () => undefined, kill: () => { killed++; } };
    return p;
  };
  const validates: string[] = [];
  const opened: string[] = [];
  const setup = createCloudSetup({
    cloud: {
      ensureBase: async () => o.base ?? { dir: '/x/cloud/o/r' },
      trustedBase: () => trusted,
      validate: async (repo) => { validates.push(repo); const c: RepoCheck = { state: o.check ?? 'checking', at: 't' }; repos[repo] = c; return c; },
      state: () => ({ sessions: [], repos }),
    },
    ...(o.pty === false ? {} : { pty }),
    openApp: async (dir) => { opened.push(dir); return o.app ?? true; },
    env: { PATH: '/bin', GH_TOKEN: 'secret' },
    every: (fn) => { ticks.push(fn); return () => { const i = ticks.indexOf(fn); if (i >= 0) ticks.splice(i, 1); }; },
  });
  const events: SetupEvent[] = [];
  setup.subscribe('o/r', (e) => events.push(e));
  return {
    setup, events, typed, spawned, validates, opened, repos,
    trust: () => { trusted = true; }, tick: () => { for (const t of [...ticks]) t(); }, ticks, out: (d: string) => data(d), exit: () => exit(), killed: () => killed,
    steps: () => events.filter((e) => e.type === 'state').map((e) => (e.type === 'state' ? e.state.step : '')),
  };
}

describe('cause of a failed setup', () => {
  // @req FR:reactor/sweep-driver/cloud.setup.cause
  it.each([
    ['Reactor could not clone o / r. Reactor could not reach GitHub.', 'no-network'],
    ['Reactor could not clone o / r. GitHub did not find the repo.', 'no-access'],
    ['Reactor could not clone o / r. GitHub denied your account access to the repo.', 'no-access'],
    ['Reactor could not clone o / r. A folder with that name already exists.', 'folder-exists'],
    ['Reactor could not clone o / r. The disk is full. Free some space.', 'disk'],
    ['Claude Code closed before the folder was trusted.', 'declined'],
    ['Claude Code is not installed.', 'no-claude'],
    ['Sign in to GitHub to run in the cloud. Run `gh auth login`.', 'signed-out'],
    ['Open a PR in this repo, then check again.', 'no-pr'],
    ['No result in 5 min. Open the session: https://x', 'timeout'],
    ['Your Claude usage limit is reached.', 'usage'],
    ['The cloud session did not start. See the run log for the output of Claude Code.', 'no-answer'],
  ])('maps %s to %s', (reason, cause) => { expect(setupCause(reason)).toBe(cause); });
  it('leaves a reason with no clear cause with none, and puts the cause on the failed state', async () => {
    expect(setupCause('Something odd.')).toBeUndefined();
    const r = rig({ base: { error: 'Reactor could not clone o / r. Reactor could not reach GitHub.' } });
    expect(await r.setup.start('o/r')).toMatchObject({ step: 'fail', cause: 'no-network' });
  });
});

describe('cloud setup of a repo', () => {
  // @req FR:reactor/sweep-driver/cloud.setup
  // @req FR:reactor/sweep-driver/cloud.setup.terminal
  // @req FR:reactor/sweep-driver/cloud.setup.detect
  // @req FR:reactor/sweep-driver/cloud.base.trust
  it('copies the repo, runs claude in a terminal the owner answers, and checks cloud once the folder is trusted', async () => {
    const r = rig();
    const s = await r.setup.start('o/r');
    expect(s).toMatchObject({ step: 'trust', terminal: 'panel', dir: '/x/cloud/o/r' });
    expect(r.spawned).toEqual([{ cmd: 'claude', args: [], cwd: '/x/cloud/o/r', env: expect.not.objectContaining({ GH_TOKEN: expect.anything() }) }]);
    r.out('Quick safety check: Is this a project you trust?');
    expect(r.events).toContainEqual({ type: 'out', data: 'Quick safety check: Is this a project you trust?' });
    // Keys reach the terminal; Reactor sends none of its own.
    expect(r.setup.input('o/r', '\r')).toBe(true);
    expect(r.typed).toEqual(['\r']);
    // No check before the trust shows.
    r.tick();
    expect(r.validates).toEqual([]);
    r.trust();
    r.tick();
    await flush();
    expect(r.killed()).toBe(1);
    expect(r.validates).toEqual(['o/r']);
    expect(r.setup.state('o/r')!.step).toBe('check');
    r.repos['o/r'] = { state: 'pass', at: 't2' };
    r.tick();
    expect(r.setup.state('o/r')).toMatchObject({ step: 'done', check: { state: 'pass' } });
    expect(r.steps()).toEqual(expect.arrayContaining(['copy', 'trust', 'check', 'done']));
    expect(r.ticks).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/cloud.setup.skip
  it('skips the trust step for a folder already trusted', async () => {
    const r = rig({ trusted: true, check: 'fail' });
    await r.setup.start('o/r');
    await flush();
    expect(r.spawned).toEqual([]);
    expect(r.validates).toEqual(['o/r']);
    expect(r.setup.state('o/r')).toMatchObject({ step: 'fail', reason: 'The cloud check failed.' });
  });
  // @req FR:reactor/sweep-driver/cloud.setup
  it('says why the copy failed, and starts again on Try again', async () => {
    const r = rig({ base: { error: 'Reactor cannot clone o/r with the GitHub CLI.' } });
    expect(await r.setup.start('o/r')).toMatchObject({ step: 'fail', reason: 'Reactor cannot clone o/r with the GitHub CLI.' });
    expect(await r.setup.start('o/r')).toMatchObject({ step: 'fail' });
    expect(r.steps().filter((x) => x === 'copy').length).toBeGreaterThanOrEqual(2);
  });
  // @req FR:reactor/sweep-driver/cloud.setup
  it('runs one setup per repo at a time, fails when claude closes with no trust, and stops on request', async () => {
    const r = rig();
    await r.setup.start('o/r');
    await r.setup.start('o/r');
    expect(r.spawned).toHaveLength(1);
    r.exit();
    expect(r.setup.state('o/r')).toMatchObject({ step: 'fail', reason: 'Claude Code closed before the folder was trusted.' });
    await r.setup.start('o/r');
    r.setup.stop('o/r');
    expect(r.setup.state('o/r')).toMatchObject({ step: 'fail', reason: 'Setup stopped.' });
    expect(r.setup.input('o/r', 'x')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.setup.fallback
  it('opens the terminal app when the panel cannot load, and still detects the trust', async () => {
    const r = rig({ pty: false });
    expect(await r.setup.start('o/r')).toMatchObject({ step: 'trust', terminal: 'app' });
    expect(r.opened).toEqual(['/x/cloud/o/r']);
    r.trust();
    r.tick();
    await flush();
    expect(r.validates).toEqual(['o/r']);
    const n = rig({ pty: false, app: false });
    expect(await n.setup.start('o/r')).toMatchObject({ terminal: 'none' });
  });
  // @req FR:reactor/sweep-driver/cloud.setup.fallback
  it('names the terminal app command of each OS', () => {
    expect(terminalApp('darwin', '/a b/c')).toEqual({ cmd: 'osascript', args: ['-e', 'tell application "Terminal" to do script "cd /a b/c && claude"', '-e', 'tell application "Terminal" to activate'] });
    expect(terminalApp('win32', 'C:\\x')).toEqual({ cmd: 'cmd.exe', args: ['/c', 'start', '"Reactor"', '/D', 'C:\\x', 'cmd.exe', '/k', 'claude'] });
    expect(terminalApp('linux', '/x')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/cloud.setup.pack
  it('loads node-pty and makes its spawn-helper executable, and answers undefined when it cannot load', () => {
    const root = mkdtempSync(join(tmpdir(), 'reactor-pty-'));
    const dir = join(root, 'node-pty');
    const pre = join(dir, 'prebuilds', `${process.platform}-${process.arch}`);
    mkdirSync(pre, { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{}');
    writeFileSync(join(pre, 'spawn-helper'), '');
    chmodSync(join(pre, 'spawn-helper'), 0o644);
    const fake = Object.assign((id: string) => { if (id === 'node-pty') return { spawn: () => ({}) }; throw new Error('no'); }, { resolve: () => join(dir, 'package.json') }) as unknown as NodeJS.Require;
    expect(loadPty(fake)).toBeTypeOf('function');
    expect(statSync(join(pre, 'spawn-helper')).mode & 0o111).not.toBe(0);
    const none = Object.assign(() => { throw new Error('none'); }, { resolve: () => '' }) as unknown as NodeJS.Require;
    expect(loadPty(none)).toBeUndefined();
  });
});

describe('cloud setup routes', () => {
  // @req FR:reactor/sweep-driver/cloud.setup.@http
  it('starts, streams, takes keys and size, and stops the setup of a repo', async () => {
    const { createCloudRoutes } = await import('../src/host/driver/executor-cloud-routes');
    const { Readable } = await import('node:stream');
    const r = rig();
    const cloud = { state: () => ({ sessions: [], repos: {} }) } as never;
    const routes = createCloudRoutes(cloud, { get: () => undefined, finish: () => undefined, update: () => undefined }, () => undefined, r.setup);
    const call = async (method: string, path: string, body?: unknown) => {
      const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path });
      let status = 0;
      const chunks: string[] = [];
      const res = { writeHead: (s: number) => { status = s; }, write: (t: string) => { chunks.push(t); }, end: (t?: string) => { if (t) chunks.push(t); } };
      await routes.handle(req as never, res as never, path.split('?')[0]!);
      return { status, text: chunks.join('') };
    };
    const stream = await call('GET', '/api/cloud/setup/events?repo=o/r');
    expect(stream.status).toBe(200);
    expect((await call('POST', '/api/cloud/setup', { repo: 'o/r' })).text).toContain('"step":"trust"');
    expect((await call('POST', '/api/cloud/setup/input', { repo: 'o/r', data: '1' })).status).toBe(200);
    expect(r.typed).toEqual(['1']);
    expect((await call('POST', '/api/cloud/setup/resize', { repo: 'o/r', cols: 120, rows: 40 })).status).toBe(200);
    expect((await call('POST', '/api/cloud/setup', { repo: 'bad' })).status).toBe(400);
    expect((await call('GET', '/api/cloud/setup')).status).toBe(405);
    expect((await call('POST', '/api/cloud/setup/stop', { repo: 'o/r' })).status).toBe(200);
    expect((await call('POST', '/api/cloud/setup/input', { repo: 'o/r', data: '1' })).status).toBe(409);
  });
});
