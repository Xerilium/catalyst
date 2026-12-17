import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { claudeRunner, createManager, managerState, readSessions, type AgentRunner, type SessionInfo } from '../src/host/manager';

const dir = mkdtempSync(join(tmpdir(), 'rx-manager-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const NOW = 1_800_000_000_000;

const make = (over: { sessions?: SessionInfo[]; values?: Record<string, string>; runner?: AgentRunner; folder?: string } = {}) => {
  const saved: string[] = [];
  const runner: AgentRunner = over.runner ?? { start: vi.fn(async () => undefined) };
  const opened: string[] = [];
  const m = createManager({
    values: () => over.values ?? {}, state: { get: () => undefined, set: (id) => { saved.push(id); } }, sessions: () => over.sessions ?? [], runner, now: () => NOW, id: () => 'new-session',
    defaultFolder: over.folder ?? join(dir, 'default'), open: (f) => opened.push(f),
  });
  return { m, saved, runner, opened };
};

describe('Sweep Manager status', () => {
  // @req FR:reactor/app/host.manager.discover
  it('is running within 2 minutes, idle within a day, and not found otherwise', async () => {
    const at = (ms: number): SessionInfo[] => [{ id: 's1', name: '👩 💻 Sweep Manager v7', updatedAt: NOW - ms }];
    expect((await make({ sessions: at(30_000) }).m.get())).toMatchObject({ status: 'running', session: 's1' });
    expect((await make({ sessions: at(3_600_000) }).m.get())).toMatchObject({ status: 'idle', session: 's1' });
    expect((await make({ sessions: at(25 * 3_600_000) }).m.get()).status).toBe('not-found');
    expect((await make({ sessions: [{ id: 'x', name: 'Chief of Staff', updatedAt: NOW }] }).m.get()).status).toBe('not-found');
  });
  it('lets a pinned session win over a newer one', async () => {
    const sessions: SessionInfo[] = [{ id: 'pin', name: 'Sweep Manager', updatedAt: NOW - 3_600_000 }, { id: 'new', name: 'Sweep Manager', updatedAt: NOW - 1000 }];
    expect(await make({ sessions, values: { 'queue.agent.manager.session': 'pin' } }).m.get()).toMatchObject({ status: 'idle', session: 'pin', pinned: 'pin' });
  });
  it('keeps the answer for 30 seconds', async () => {
    let t = NOW; let calls = 0;
    const m = createManager({ values: () => ({}), state: { get: () => undefined, set: () => undefined }, sessions: () => { calls++; return []; }, now: () => t, defaultFolder: dir });
    await m.get(); t += 20_000; await m.get(); expect(calls).toBe(1);
    t += 20_000; await m.get(); expect(calls).toBe(2);
  });
  // @req FR:reactor/app/host.manager.folder
  // @req FR:reactor/app/host.manager.workers
  it('defaults the folder and the workers, and takes the settings', async () => {
    expect(await make().m.get()).toMatchObject({ folder: join(dir, 'default'), defaultFolder: join(dir, 'default'), maxWorkers: 3 });
    expect(await make({ values: { 'queue.agent.manager.repo': join(dir, 'mine'), 'queue.agent.maxWorkers': '5' } }).m.get()).toMatchObject({ folder: join(dir, 'mine'), maxWorkers: 5 });
    expect((await make({ values: { 'queue.agent.maxWorkers': '14' } }).m.get()).maxWorkers).toBe(14);
    expect((await make({ values: { 'queue.agent.maxWorkers': '99' } }).m.get()).maxWorkers).toBe(3);
  });
});

describe('Start Sweep Manager', () => {
  // @req FR:reactor/app/host.manager.start
  // @req FR:reactor/app/host.manager.template
  it('makes the folder and the agent files, starts through the runner, and pins the session', async () => {
    const folder = join(dir, 'start-1');
    const { m, saved, runner } = make({ folder });
    expect(existsSync(folder)).toBe(false);
    const v = await m.start();
    expect(runner.start).toHaveBeenCalledWith({ cwd: folder, sessionId: 'new-session' });
    expect(existsSync(join(folder, '.claude', 'agents', 'pr-sweep-manager.md'))).toBe(true);
    expect(saved).toEqual(['new-session']);
    expect(v.status).toBe('running');
  });
  it('never overwrites an agent file that is there', async () => {
    const folder = join(dir, 'start-2');
    mkdirSync(join(folder, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(folder, '.claude', 'agents', 'pr-sweep-manager.md'), 'mine');
    await make({ folder }).m.start();
    expect(readFileSync(join(folder, '.claude', 'agents', 'pr-sweep-manager.md'), 'utf8')).toBe('mine');
  });
  it('refuses to start beside a manager that is found', async () => {
    const { m, runner } = make({ sessions: [{ id: 's', name: 'Sweep Manager', updatedAt: NOW }], folder: join(dir, 'start-3') });
    await expect(m.start()).rejects.toMatchObject({ status: 409 });
    expect(runner.start).not.toHaveBeenCalled();
  });
  it('does not pin a session when the runner fails', async () => {
    const { m, saved } = make({ folder: join(dir, 'start-4'), runner: { start: async () => { throw new Error('no claude'); } } });
    await expect(m.start()).rejects.toThrow('no claude');
    expect(saved).toEqual([]);
  });
  // @req FR:reactor/app/host.manager.folder
  it('makes the folder when the owner opens it before the first start', async () => {
    const folder = join(dir, 'start-5');
    const { m, opened } = make({ folder });
    expect(existsSync(folder)).toBe(false);
    m.reveal();
    expect(existsSync(folder)).toBe(true);
    expect(opened).toEqual([folder]);
  });
  // @req FR:reactor/app/host.manager.discover
  it('answers the session name', async () => {
    expect((await make({ sessions: [{ id: 's1', name: 'Sweep Manager v7', updatedAt: NOW - 1000 }] }).m.get()).sessionName).toBe('Sweep Manager v7');
    expect((await make().m.get()).sessionName).toBeUndefined();
  });
});

describe('the Claude runner', () => {
  // @req FR:reactor/app/host.manager.start
  it('runs claude with the agent and the session id in the folder, and never in a test for real', async () => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const spawn = vi.fn(() => { queueMicrotask(() => child.emit('spawn')); return child; });
    await claudeRunner(spawn as never).start({ cwd: '/work', sessionId: 'abc' });
    expect(spawn).toHaveBeenCalledWith('claude', ['--agent', 'pr-sweep-manager', '--session-id', 'abc', '--name', 'Sweep Manager'], { cwd: '/work', detached: true, stdio: 'ignore' });
    expect(child.unref).toHaveBeenCalled();
  });
  // @req FR:reactor/sweep-driver/switch.never.manager
  it('starts the manager with no token, the deny list, and the guard hook', async () => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const spawn = vi.fn((..._a: unknown[]) => { queueMicrotask(() => child.emit('spawn')); return child; });
    await claudeRunner(spawn as never, { env: () => ({ PATH: '/bin' }), deny: () => ['Bash(gh pr merge:*)'], settings: () => '{"hooks":{}}' }).start({ cwd: '/work', sessionId: 'abc' });
    const [cmd, args, opts] = spawn.mock.calls[0] as [string, string[], Record<string, unknown>];
    expect(cmd).toBe('claude');
    expect(args).toEqual(['--agent', 'pr-sweep-manager', '--session-id', 'abc', '--name', 'Sweep Manager', '--disallowedTools', 'Bash(gh pr merge:*)', '--settings', '{"hooks":{}}']);
    expect(opts.env).toEqual({ PATH: '/bin' });
  });
  // @req FR:reactor/app/host.manager.start
  it('keeps the started session in its own state file, not in the settings', () => {
    const st = managerState(join(dir, 'state', 'manager.json'));
    expect(st.get()).toBeUndefined();
    st.set('s9');
    expect(st.get()).toBe('s9');
    const m = createManager({ values: () => ({}), state: st, sessions: () => [{ id: 's9', name: 'Other', updatedAt: NOW - 1000 }], now: () => NOW, defaultFolder: join(dir, 'd9') });
    return m.get().then((v) => expect(v).toMatchObject({ pinned: 's9', session: 's9' }));
  });
  it('says plainly when claude is not installed', async () => {
    const child = new EventEmitter();
    const spawn = vi.fn(() => { queueMicrotask(() => child.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }))); return child; });
    await expect(claudeRunner(spawn as never).start({ cwd: '/w', sessionId: 'a' })).rejects.toMatchObject({ message: expect.stringContaining('not installed') });
  });
});

describe('session discovery', () => {
  // @req FR:reactor/app/host.manager.discover
  it('reads the last name of each recent transcript from the Claude folder, and skips old ones', () => {
    const home = join(dir, 'home');
    const proj = join(home, '.claude', 'projects', 'p1');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 'a.jsonl'), '{"type":"agent-name","agentName":"Old name","sessionId":"a"}\n{"type":"custom-title","customTitle":"Sweep Manager v7","sessionId":"a"}\n');
    writeFileSync(join(proj, 'b.jsonl'), '{"type":"agent-name","agentName":"Stale","sessionId":"b"}\n');
    const old = new Date(Date.now() - 3 * 86_400_000);
    utimesSync(join(proj, 'b.jsonl'), old, old);
    const found = readSessions({ env: {}, home });
    expect(found.map((s) => [s.id, s.name])).toEqual([['a', 'Sweep Manager v7']]);
    expect(readSessions({ env: { CLAUDE_CONFIG_DIR: join(dir, 'nowhere') }, home })).toEqual([]);
  });
});
