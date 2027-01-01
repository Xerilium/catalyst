import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { agentChoice } from '@xerilium/catalyst-queue/settings';
import { bundledCatalyst, createDeps, declaresCatalyst } from '../src/host/driver/deps';
import { execFileSync } from 'node:child_process';
import { agentKindOf, createUiExecutor, launchLine, projectName, savedSession, stableFolder, type Work } from '../src/host/driver/executor';
import { LaunchError, cliRunner, killTree, sdkRunner, type LaunchSpec, type RunHandle, type RunResult, type Runner } from '../src/host/driver/runner';
import { createWorktrees, folderOf, SHALLOW_AT, sourceOf, STATS_MS, tilde, worktreeCapGB } from '../src/host/driver/worktree';

const work = (o: Partial<Work> = {}): Work => ({ id: 'q1', key: 'o/r#5', kind: 'sweep', repoClass: 'catalyst', command: '/catalyst:pr-sweep 5', at: '2026-12-17T10:00:00Z', ...o });
const wts = { prepare: async () => ({ dir: '/w/1', cleanup: async () => { cleaned++; } }) };
let cleaned = 0;

/** A fake `exec` where the PR is the owner's own, so the repo installs and its Catalyst runs. */
type ExecFake = NonNullable<Parameters<typeof createUiExecutor>[0]['exec']>;
const asOwner = (f: (...a: Parameters<ExecFake>) => ReturnType<ExecFake>): ExecFake => async (c, a, o) => (c === 'gh' ? { code: 0, out: a[1] === 'view' ? JSON.stringify({ headRefName: 'h', baseRefName: 'main', isCrossRepository: false, author: { login: 'me' } }) : 'me\n' } : f(c, a, o));
/** A runner whose launch and run the test scripts. */
function fakeRunner(name: string, o: { can?: boolean; launch?: 'ok' | 'fail'; result?: RunResult; ownFolder?: boolean } = {}) {
  const specs: LaunchSpec[] = [];
  let finish: (r: RunResult) => void = () => undefined;
  const handle = (): RunHandle => {
    const done = o.result ? Promise.resolve(o.result) : new Promise<RunResult>((r) => { finish = r; });
    return { pid: 77, done, cancel: () => finish({ ok: false, cancelled: true }) };
  };
  const r: Runner = { name, ownFolder: o.ownFolder ?? false, canLaunch: () => o.can ?? true, launch: async (spec) => { specs.push(spec); if (o.launch === 'fail') throw new LaunchError(`${name} down`); return handle(); } };
  return { r, specs, finish: (x: RunResult) => finish(x) };
}
const exec = (runners: Runner[], extra: Partial<Parameters<typeof createUiExecutor>[0]> = {}) => createUiExecutor({ runners, lists: () => ({ allow: ['Read'], deny: ['Bash(gh pr merge:*)'] }), worktrees: wts, env: { PATH: '/bin', GH_TOKEN: 'secret' }, sessionKnown: () => true, ...extra });
type Spawned = { backend: string; pid?: number; command?: string; ranWith?: string };
const ctx = () => { const ac = new AbortController(); const spawned: Spawned[] = []; return { ac, spawned, c: { signal: ac.signal, spawned: (i: Spawned) => spawned.push(i) } }; };

describe('ui executor', () => {
  // @req FR:reactor/sweep-driver/run.backend
  it('uses the first backend that can launch, and skips one that cannot', async () => {
    const m = fakeRunner('sdk', { can: false });
    const s = fakeRunner('sdk', { can: false });
    const c = fakeRunner('cli', { result: { ok: true } });
    const x = ctx();
    expect(await exec([m.r, s.r, c.r]).run(work(), x.c)).toEqual({ status: 'done' });
    expect(m.specs).toHaveLength(0);
    expect(c.specs).toHaveLength(1);
    // A local run names Reactor as the driver. @req FR:reactor/sweep-driver/context.comment.driver
    expect(c.specs[0]!.env.CATALYST_DRIVER).toBe('reactor');
    // The literal command, with only the task line of the prompt. @req FR:reactor/sweep-driver/registry.record.command @req FR:reactor/sweep-driver/registry.record.with
    expect(x.spawned).toEqual([{ backend: 'cli', pid: 77, cwd: expect.any(String), command: '/catalyst:pr-sweep 5', ranWith: 'claude -p' }]);
  });
  /**
   * @req FR:reactor/sweep-driver/registry.record.command
   * @req FR:reactor/sweep-driver/registry.private.body
   */
  it('says what Reactor sent as the task line only, hides a token and the home folder, and says what ran it with another text', () => {
    expect(launchLine('cli', { resume: 'sess-1234567' }, '/catalyst:pr-review 2435\nThe rest of the prompt')).toEqual({ command: '/catalyst:pr-review 2435', ranWith: 'claude -p' });
    expect(launchLine('cli', {}, '/catalyst:pr-review 2435', 'claude -p --verbose').ranWith).toBe('claude -p --verbose');
    expect(launchLine('cli', {}, `Use ghp_${'a'.repeat(30)} in ${homedir()}/x`).command).toBe('Use [redacted] in ~/x');
    expect(launchLine('sdk', { maxTurns: 1 }, 'Say ok').ranWith).toBe('Claude Agent SDK');
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('tries the next backend only when a launch fails', async () => {
    const m = fakeRunner('sdk', { launch: 'fail' });
    const c = fakeRunner('cli', { result: { ok: true } });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toEqual({ status: 'done' });
    expect(m.specs).toHaveLength(1);
    expect(c.specs).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('fails with the last launch error when no backend starts', async () => {
    const m = fakeRunner('sdk', { launch: 'fail' });
    const c = fakeRunner('cli', { launch: 'fail' });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toMatchObject({ status: 'failed', error: 'cli down', retryable: false });
  });
  // @req FR:reactor/sweep-driver/run.backend.runfail
  it('does not try the next backend when a run fails', async () => {
    const m = fakeRunner('sdk', { result: { ok: false, error: 'bad', retryable: true } });
    const c = fakeRunner('cli', { result: { ok: true } });
    expect(await exec([m.r, c.r]).run(work(), ctx().c)).toEqual({ status: 'failed', error: 'bad', retryable: true });
    expect(c.specs).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('cancels the handle when the signal aborts', async () => {
    const c = fakeRunner('cli');
    const x = ctx();
    const p = exec([c.r]).run(work(), x.c);
    await new Promise((r) => setTimeout(r, 0));
    x.ac.abort();
    expect(await p).toEqual({ status: 'cancelled' });
  });
  // @req FR:reactor/sweep-driver/switch.never.tools
  // @req FR:reactor/sweep-driver/switch.never.prompt
  // @req NFR:reactor/sweep-driver/safe
  it('gives a run the deny list and no token', async () => {
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r]).run(work(), ctx().c);
    const s = c.specs[0]!;
    expect(s.deny).toContain('Bash(gh pr merge:*)');
    expect(s.env.GH_TOKEN).toBeUndefined();
    expect(s.env.PATH).toBe('/bin');
  });
  // @req FR:reactor/sweep-driver/run.worktree
  it('runs in a worktree it cleans up, except for a backend with its own folder', async () => {
    cleaned = 0;
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r]).run(work(), ctx().c);
    expect(c.specs[0]!.cwd).toBe('/w/1');
    expect(cleaned).toBe(1);
    const m = fakeRunner('sdk', { result: { ok: true }, ownFolder: true });
    await exec([m.r]).run(work(), ctx().c);
    expect(cleaned).toBe(1);
  });
  // @req FR:reactor/sweep-driver/merge.bundled.none
  it('tries no merge install again in a repo with no Catalyst, and says why once', async () => {
    let installs = 0;
    const merge = () => ({ facts: async () => ({ labels: ['Autopilot'] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined });
    const inRepo = { exec: asOwner(async () => ({ code: 0, out: '' })), deps: { ensure: async (...a: unknown[]) => { if (a[5] !== 'pr') return { ok: true as const, cmd: (args: string[]) => ['catalyst', args] }; installs++; return { ok: false as const, error: 'Catalyst is not installed in o/r.' }; } } as never };
    const x = exec([fakeRunner('cli', { result: { ok: true } }).r], { merge, ...inRepo });
    expect(await x.run(work(), ctx().c)).toMatchObject({ status: 'done', noMerge: 'Catalyst is not installed in o/r.' });
    expect(await x.run(work(), ctx().c)).not.toHaveProperty('noMerge');
    expect(installs).toBe(1);
  });
  // @req FR:reactor/sweep-driver/merge.bundled
  it.each([
    ['declares no Catalyst, with a leftover bin in node_modules', false, undefined, 'node /reactor/catalyst.js pr 5'],
    ['declares a Catalyst with no pr command', true, 'old' as const, 'node /reactor/catalyst.js pr 5'],
    ['declares a Catalyst that is not installed', true, 'missing' as const, 'node /reactor/catalyst.js pr 5'],
    ['has another package as catalyst', true, 'wrong' as const, 'node /reactor/catalyst.js pr 5'],
    ['has its own Catalyst', true, undefined, 'npx --no catalyst pr 5'],
  ])('merges a repo that %s with the right Catalyst', async (_n, declares, broken, ran) => {
    const calls: string[] = [];
    let installs = 0;
    const merge = () => ({ facts: async () => ({ labels: ['Autopilot'] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined });
    const ensure = async (...a: unknown[]) => { if (a[5] !== 'pr') return { ok: true as const, cmd: (args: string[]) => ['npx', args] as [string, string[]] }; installs++; return broken ? { ok: false as const, error: 'Catalyst is not installed in o/r.', output: '', catalyst: broken } : { ok: true as const, cmd: (args: string[]) => ['npx', ['--no', 'catalyst', ...args]] as [string, string[]] }; };
    const x = exec([fakeRunner('cli', { result: { ok: true } }).r], { merge, declares: () => declares, bundled: () => ({ bin: '/reactor/catalyst.js' }), exec: asOwner(async (c, a) => { calls.push([c, ...a].join(' ')); return { code: 0, out: '' }; }), deps: { ensure } as never });
    expect(await x.run(work(), ctx().c)).not.toHaveProperty('noMerge');
    expect(calls).toEqual([ran]);
    // A repo that declares none needs no install.
    expect(installs).toBe(declares ? 1 : 0);
  });
  // @req FR:reactor/decisions/card.retired.own
  it.each(['old', 'wrong', 'build', 'missing'] as const)('runs in a repo whose Catalyst is %s, with the Catalyst of Reactor', async (broken) => {
    const c = fakeRunner('cli', { result: { ok: true } });
    const ensure = async () => ({ ok: false as const, error: 'Broken.', catalyst: broken });
    const x = exec([c.r], { exec: asOwner(async () => ({ code: 0, out: '' })), bundled: () => ({ bin: '/reactor/catalyst.js' }), deps: { ensure } as never });
    expect(await x.run(work(), ctx().c)).not.toHaveProperty('noCatalyst');
    expect(c.specs).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/merge.bundled.clean
  it('leaves the git status of the checkout as it was when the step writes its run files', async () => {
    const home = mkdtempSync(join(tmpdir(), 'reactor-own-'));
    const repo = join(home, 'repo');
    const tree = join(home, 'tree');
    const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).toString();
    mkdirSync(repo);
    git('init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git('add', 'a.txt');
    git('commit', '-qm', 'a');
    writeFileSync(join(repo, 'mine.txt'), 'uncommitted');
    const before = git('status', '--porcelain', '--untracked-files=all');
    const worktrees = { prepare: async () => { git('worktree', 'add', '-q', '--detach', tree); return { dir: tree, cleanup: async () => { git('worktree', 'remove', '--force', tree); } }; } };
    const merge = () => ({ facts: async () => ({ labels: ['Autopilot'] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined });
    let wrote = '';
    const x = exec([fakeRunner('cli', { result: { ok: true }, ownFolder: true }).r], { merge, worktrees, declares: () => false, bundled: () => ({ bin: '/reactor/catalyst.js' }), exec: asOwner(async (c: string, _a: string[], o: { cwd: string }) => { if (c === 'node') { wrote = join(o.cwd, '.xe', 'runs'); mkdirSync(wrote, { recursive: true }); writeFileSync(join(wrote, 'run.json'), '{}'); } return { code: 0, out: '' }; }) });
    await x.run(work(), ctx().c);
    expect(wrote).toContain(tree);
    expect(git('status', '--porcelain', '--untracked-files=all')).toBe(before);
    expect(git('worktree', 'list').trim().split('\n')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/merge.bundled.stale @req FR:reactor/sweep-driver/merge.bundled.none
  it('finds the shipped Catalyst above the app folder, and refuses a stale build', () => {
    const root = mkdtempSync(join(tmpdir(), 'reactor-cli-'));
    const app = join(root, 'apps', 'reactor');
    const put = (f: string, text: string) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };
    mkdirSync(app, { recursive: true });
    expect(bundledCatalyst(app)).toBeUndefined();
    put('package.json', JSON.stringify({ name: '@xerilium/catalyst', version: '1.0.0', bin: { catalyst: './launchers/catalyst.js' } }));
    put('launchers/catalyst.js', '');
    expect(bundledCatalyst(app)).toMatchObject({ error: expect.stringContaining('npm run build') });
    put('src/resources/playbooks/autopilot-pull-request.yaml', 'new gates');
    put('dist/cli/index.js', '');
    put('dist/playbooks/autopilot-pull-request.yaml', 'old gates');
    expect(bundledCatalyst(app)).toMatchObject({ error: expect.stringContaining('npm run build') });
    put('dist/playbooks/autopilot-pull-request.yaml', 'new gates');
    expect(bundledCatalyst(app)).toEqual({ bin: join(root, 'launchers', 'catalyst.js') });
    expect(declaresCatalyst(app)).toBe(false);
    put('apps/reactor/package.json', JSON.stringify({ devDependencies: { '@xerilium/catalyst': '1' } }));
    expect(declaresCatalyst(app)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/merge
  it('ends a done sweep with the guarded merge step, and no other kind', async () => {
    const calls: string[] = [];
    const merge = () => ({ facts: async () => ({ labels: ['Autopilot'] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined });
    const c = fakeRunner('cli', { result: { ok: true } });
    // The step runs the copy of the repo in a worktree of the PR, with no download. @req FR:reactor/sweep-driver/status.deps
    const inRepo = { exec: asOwner(async (cmd, args) => { if (args.includes('--help')) return { code: 0, out: 'Commands:\n  pr  Update a PR' }; if (args.includes('--version')) return { code: 0, out: 'catalyst 1.0.0' }; calls.push([cmd, ...args].join(' ')); return { code: 0, out: '' }; }), deps: createDeps({ exists: (p) => p.endsWith('package-lock.json') || p.includes('node_modules'), version: () => '1.0.0', stamp: () => 's' }) };
    await exec([c.r], { merge, ...inRepo }).run(work(), ctx().c);
    expect(calls.filter((c) => !c.startsWith('gh pr view'))).toEqual(['npx --no catalyst pr 5']);
    await exec([c.r], { merge, ...inRepo }).run(work({ kind: 'review' }), ctx().c);
    expect(calls.filter((c) => c.startsWith('npx'))).toHaveLength(1);
    const f = fakeRunner('cli', { result: { ok: false } });
    await exec([f.r], { merge, ...inRepo }).run(work(), ctx().c);
    expect(calls.filter((c) => c.startsWith('npx'))).toHaveLength(1);
  });
});

/** A fake child process. */
function fakeChild(pid = 4242) {
  const c = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stdin: { end: (t: string) => void; on: () => void }; input: string };
  c.pid = pid; c.stdout = new EventEmitter(); c.input = '';
  c.stdin = { end: (t: string) => { c.input = t; }, on: () => undefined };
  return c;
}
const spec = (): LaunchSpec => ({ prompt: 'SECRET PROMPT', cwd: '/w', allow: ['Read', 'Bash(ls:*)'], deny: ['Bash(gh pr merge:*)'], env: { PATH: '/bin' }, work: work() });

describe('cli runner', () => {
  // @req FR:reactor/sweep-driver/switch.never.hook
  it('passes the guard hook settings to claude, and the executor hands them on', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    await r.launch({ ...spec(), settings: '{"hooks":{}}' });
    expect(seen.slice(-2)).toEqual(['--settings', '{"hooks":{}}']);
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r], { settings: () => 'H' }).run(work(), ctx().c);
    expect(c.specs[0]!.settings).toBe('H');
  });
  // @req FR:reactor/sweep-driver/run.prompt.instructions
  it('narrows no setting source, so a run reads the user settings and CLAUDE.md as the own session of the owner does', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    await r.launch(spec());
    expect(seen.join(' ')).not.toMatch(/--setting-sources|--bare|--safe-mode/);
  });
  // @req FR:reactor/sweep-driver/run.prompt.instructions.above
  it('gives claude the instructions of the owner, and records none of their text', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), appendSystem: 'RULES', instructions: 'PRIVATE TEXT' });
    expect(seen[seen.indexOf('--append-system-prompt') + 1]).toBe('RULES\n\nPRIVATE TEXT');
    expect(`${h.ranWith} ${JSON.stringify(h.ranArgs)}`).not.toContain('PRIVATE');
    expect(h.ranWith).toContain('<instructions>');
  });
  // @req FR:reactor/sweep-driver/run.backend
  it('spawns claude -p with stream-json, the lists, and the prompt on stdin', async () => {
    const child = fakeChild();
    let seen: { cmd: string; args: string[]; opts: Record<string, unknown> } | undefined;
    const r = cliRunner({ spawn: ((cmd: string, args: string[], opts: Record<string, unknown>) => { seen = { cmd, args, opts }; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch(spec());
    expect(seen!.cmd).toBe('claude');
    expect(seen!.args).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--allowedTools', 'Read,Bash(ls:*)', '--disallowedTools', 'Bash(gh pr merge:*)']);
    expect(seen!.args.join(' ')).not.toContain('SECRET PROMPT');
    expect(seen!.opts).toMatchObject({ cwd: '/w', env: { PATH: '/bin' }, detached: true });
    expect(child.input).toBe('SECRET PROMPT');
    expect(h.pid).toBe(4242);
    child.stdout.emit('data', Buffer.from('{"type":"assistant"}\n{"type":"result","is_error":false}\n'));
    child.emit('close', 0);
    // The exit code is kept for the run details. @req FR:reactor/sweep-driver/registry.record
    expect(await h.done).toEqual({ ok: true, exitCode: 0 });
  });
  /**
   * @req FR:reactor/sweep-driver/verify.same
   * @req FR:reactor/sweep-driver/verify.pass
   */
  it('limits the AI test to one turn and answers its words, and answers the words of a real run as its report', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), maxTurns: 1 });
    expect(seen.slice(-2)).toEqual(['--max-turns', '1']);
    child.stdout.emit('data', Buffer.from('{"type":"result","is_error":false,"result":"OK"}\n'));
    child.emit('close', 0);
    expect(await h.done).toEqual({ ok: true, exitCode: 0, text: 'OK' });
    const c2 = fakeChild();
    const r2 = cliRunner({ spawn: (() => { setTimeout(() => c2.emit('spawn'), 0); return c2; }) as never, platform: 'darwin' });
    const h2 = await r2.launch(spec());
    c2.stdout.emit('data', Buffer.from('{"type":"result","is_error":false,"result":"I did things"}\n'));
    c2.emit('close', 0);
    expect(await h2.done).toEqual({ ok: true, exitCode: 0, report: 'I did things' });
  });
  /**
   * @req FR:reactor/sweep-driver/context.resume
   * @req FR:reactor/sweep-driver/context.resume.fallback
   */
  it('resumes the session it is given, answers the session id, and tells a lost session apart', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), resume: 'sess-1234567' });
    expect(seen.slice(-2)).toEqual(['--resume', 'sess-1234567']);
    child.stdout.emit('data', Buffer.from('{"type":"system","session_id":"sess-1234567"}\n{"type":"result","is_error":false,"result":"ok"}\n'));
    child.emit('close', 0);
    expect(await h.done).toEqual({ ok: true, exitCode: 0, sessionId: 'sess-1234567', report: 'ok' });
    const lost = fakeChild();
    const r2 = cliRunner({ spawn: (() => { setTimeout(() => lost.emit('spawn'), 0); return lost; }) as never, platform: 'darwin' });
    const h2 = await r2.launch({ ...spec(), resume: 'gone-1234567' });
    lost.emit('close', 1);
    expect(await h2.done).toMatchObject({ ok: false, resumeFailed: true });
  });
  // @req FR:reactor/sweep-driver/context.resume.lost
  it('tells a lost session apart when Claude Code answers No conversation found in an error result', async () => {
    const lost = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => lost.emit('spawn'), 0); return lost; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), resume: 'gone-1234567' });
    lost.stdout.emit('data', Buffer.from('{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"new-7654321","errors":["No conversation found with session ID: gone-1234567"]}\n'));
    lost.emit('close', 1);
    expect(await h.done).toMatchObject({ ok: false, resumeFailed: true });
  });
  // @req FR:reactor/sweep-driver/run.backend.runfail
  it('reports a failed run as a result, retryable on a crash and not on an agent error', async () => {
    const mk = async () => { const child = fakeChild(); const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never }); return { child, h: await r.launch(spec()) }; };
    const a = await mk();
    a.child.emit('close', 139);
    expect(await a.h.done).toMatchObject({ ok: false, retryable: true });
    const b = await mk();
    b.child.stdout.emit('data', Buffer.from('{"type":"result","is_error":true}\n'));
    b.child.emit('close', 1);
    expect(await b.h.done).toMatchObject({ ok: false, retryable: false });
  });
  // @req FR:reactor/sweep-driver/run.retry.reason
  it('carries the agent message of a failed run, such as a missing sign-in', async () => {
    const child = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never });
    const h = await r.launch(spec());
    child.stdout.emit('data', Buffer.from('{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}\n'));
    child.emit('close', 1);
    expect(await h.done).toMatchObject({ ok: false, error: 'The AI reported an error: Not logged in · Please run /login' });
  });
  // @req FR:reactor/sweep-driver/run.retry.reason
  // @req FR:reactor/sweep-driver/cause
  it('says the error line of a failed result with no text, from its listed errors or its stderr, hidden and short, and the plain sentence only with none', async () => {
    const run = async (lines: string[], err = '') => {
      const child = fakeChild() as ReturnType<typeof fakeChild> & { stderr: EventEmitter };
      child.stderr = new EventEmitter();
      const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never });
      const h = await r.launch(spec());
      if (err) child.stderr.emit('data', Buffer.from(err));
      for (const l of lines) child.stdout.emit('data', Buffer.from(`${l}\n`));
      child.emit('close', 1);
      return (await h.done) as { error?: string };
    };
    expect((await run(['{"type":"result","is_error":true,"errors":["Error: gh pr view failed: HTTP 502"]}'])).error).toBe('The AI reported an error: Error: gh pr view failed: HTTP 502.');
    expect((await run(['{"type":"result","is_error":true}'], 'Error: token ghp_abcdefghijklmnopqrstuvwxyz0123 was refused\n')).error).not.toContain('ghp_');
    expect((await run(['{"type":"result","is_error":true}'], 'npm error code ENOSPC\n')).error).toBe('The disk is full. Free some space.');
    expect((await run(['{"type":"result","is_error":true,"subtype":"error_max_turns"}'])).error).toBe('The AI reported an error: error max turns.');
    expect((await run(['{"type":"result","is_error":true}'])).error).toBe('The AI reported an error.');
  });
  // @req FR:reactor/sweep-driver/run.backend.fallback
  it('rejects with a LaunchError when claude is not found', async () => {
    const child = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' })), 0); return child; }) as never });
    await expect(r.launch(spec())).rejects.toBeInstanceOf(LaunchError);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('cancels with a polite stop, then a forced stop after the grace time', async () => {
    const child = fakeChild(900);
    const sent: [number, string][] = [];
    const timers: (() => void)[] = [];
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'linux', kill: (p, s) => { sent.push([p, s]); }, timer: (fn) => { timers.push(fn); return undefined; } });
    const h = await r.launch(spec());
    h.cancel(); h.cancel();
    expect(sent).toEqual([[-900, 'SIGTERM']]);
    timers[0]!();
    expect(sent).toEqual([[-900, 'SIGTERM'], [-900, 'SIGKILL']]);
    child.emit('close', null);
    expect(await h.done).toEqual({ ok: false, cancelled: true });
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('drops the forced stop when the run ended in time', async () => {
    const child = fakeChild(901);
    const sent: string[] = [];
    const timers: (() => void)[] = [];
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'linux', kill: (_p, s) => { sent.push(s); }, timer: (fn) => { timers.push(fn); return undefined; } });
    const h = await r.launch(spec());
    h.cancel();
    child.emit('close', 0);
    timers[0]!();
    expect(sent).toEqual(['SIGTERM']);
  });
});

describe('kill tree', () => {
  // @req FR:reactor/sweep-driver/run.cancel
  it('uses taskkill /T, then /T /F, on Windows', () => {
    const calls: string[][] = [];
    const timers: (() => void)[] = [];
    killTree({ pid: 50, platform: 'win32', taskkill: (a) => calls.push(a), timer: (fn) => { timers.push(fn); return undefined; } });
    expect(calls).toEqual([['/PID', '50', '/T']]);
    timers[0]!();
    expect(calls[1]).toEqual(['/PID', '50', '/T', '/F']);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('falls back to the pid when the group is gone, and waits 5 seconds by default', () => {
    const sent: number[] = [];
    let waited = 0;
    killTree({ pid: 7, platform: 'darwin', kill: (p) => { sent.push(p); if (p < 0) throw new Error('ESRCH'); }, timer: (_f, ms) => { waited = ms; return undefined; } });
    expect(sent).toEqual([-7, 7]);
    expect(waited).toBe(5000);
  });
});

describe('other backends', () => {
  // @req FR:reactor/sweep-driver/run.backend
  // @req FR:reactor/sweep-driver/run.backend.stub
  it('reports the SDK as unavailable until it is built', async () => {
    expect(sdkRunner().canLaunch(work())).toBe(false);
    await expect(sdkRunner().launch(spec())).rejects.toBeInstanceOf(LaunchError);
  });
});

describe('folder names', () => {
  // @req FR:reactor/sweep-driver/prep.resolve.limit
  it('keeps the folder of a status update short, whatever the length of its request id', () => {
    const id = `${'rerun:'.repeat(200)}status:o/r#1`;
    expect(stableFolder(work({ kind: 'update-status', id })).length).toBeLessThan(80);
    expect(stableFolder(work({ kind: 'update-status', id: 'status:o/r#1' }))).toMatch(/^status_o_r_1-/);
  });
});

describe('worktrees', () => {
  /** A fake disk and git: folders, files, and the branches of each source repo. */
  const world = (o: { origin?: string; fetchFails?: boolean; checkout?: boolean; open?: Set<string>; capGB?: number; disk?: Record<string, number> } = {}) => {
    const dirty = new Set<string>();
    const ahead = new Set<string>();
    // Folders whose PR was force-pushed: the old head is not in the new one, and nothing was added to it.
    const forced = new Set<string>();
    const held = new Map<string, string>();
    const notes: [string, string][] = [];
    let clockMs = 1000;
    const dirs = new Set<string>();
    const files = new Map<string, string>();
    const branches = new Map<string, Set<string>>();
    const calls: string[][] = [];
    const removed: string[] = [];
    const dev = join('/dev', 'r');
    if (o.checkout !== false) { dirs.add(join(dev, '.git')); branches.set(dev, new Set(['main', 'feature-x'])); }
    const git = async (c: string, a: string[]): Promise<string> => {
      calls.push([c, ...a]);
      if (c === 'gh') { const d = a[3]!; dirs.add(join(d, '.git')); branches.set(d, new Set(['main'])); return ''; }
      const src = a[1]!;
      const verb = a[2];
      if (verb === 'remote') return o.origin ?? 'git@github.com:O/R.git\n';
      if (verb === 'status') return dirty.has(src) ? ' M file.ts\n' : '';
      if (verb === 'rev-list') return ahead.has(src) ? '1\n' : forced.has(src) && String(a[4]).startsWith('FETCH_HEAD') ? '2\n' : '0\n';
      if (verb === 'reset') return '';
      if (verb === 'fetch') { if (o.fetchFails) throw new Error('no PR head'); const b = a[5]!.split(':refs/heads/')[1]; if (b) branches.get(src)?.add(b); return ''; }
      if (verb === 'worktree' && a[3] === 'add') {
        const b = a[4] === '-b' ? a[5]! : a[5]!;
        const d = a[4] === '-b' ? a[6]! : a[4]!;
        branches.get(src)?.add(b);
        held.set(b, d);
        dirs.add(d);
        files.set(join(d, '.git'), `gitdir: ${src}/.git/worktrees/${d.split('/').pop()}\n`);
        return '';
      }
      if (verb === 'branch') { const h = held.get(a[4]!); if (h && dirs.has(h)) throw new Error('checked out'); branches.get(src)?.delete(a[4]!); return ''; }
      if (verb === 'worktree' && a[3] === 'remove') { dirs.delete(a[5] === '--force' ? a[6]! : a[5]!); return ''; }
      if (verb === 'for-each-ref') return [...(branches.get(src) ?? [])].filter((b) => b.startsWith('reactor/run-')).join('\n');
      return '';
    };
    let skew = 0;
    const w = createWorktrees({
      checkouts: () => '/dev', root: () => '/r/wt', repos: () => '/r/repos', sourcesFile: '/r/sources.json', git,
      exists: (p) => dirs.has(p) || files.has(p), mkdir: (d) => { dirs.add(d); }, remove: (d) => { removed.push(d); dirs.delete(d); files.delete(join(d, '.git')); },
      list: (d) => [...new Set([...dirs, ...files.keys()].filter((p) => p.startsWith(`${d}/`)).map((p) => p.slice(d.length + 1).split('/')[0]!))],
      read: (f) => { if (!files.has(f)) throw new Error('none'); return files.get(f)!; },
      write: (f, d) => { files.set(f, JSON.stringify(d)); },
      volume: async () => ({ usedMB: 400_000, totalMB: 1_000_000 }),
      diskKB: async (d) => (d.length === 1 && o.disk?.[d[0]!] !== undefined ? o.disk[d[0]!]! : o.disk?.total ?? 2048),
      now: () => (clockMs += 10 + skew), indexFile: '/r/index.json', capGB: () => o.capGB ?? 20, open: () => o.open, notify: (k, what) => { notes.push([k, what]); },
    });
    // The sources file lives in the fake disk too.
    return { w, calls, removed, branches, dirs, files, dev, dirty, ahead, forced, notes, age: (ms: number) => { skew += ms; } };
  };
  // @req FR:reactor/sweep-driver/run.worktree.stable
  // @req FR:reactor/sweep-driver/run.worktree.reuse
  it('reuses the kept worktree of a PR at the same path: fetch and reset, no new worktree, and a held path gets a name of its own', async () => {
    const x = world();
    const first = await x.w.prepare(work(), 'o_r_5');
    await first.cleanup();
    const adds = () => x.calls.filter((c) => c[3] === 'worktree' && c[4] === 'add').length;
    expect(adds()).toBe(1);
    const again = await x.w.prepare(work(), 'o_r_5');
    expect(again.dir).toBe(first.dir);
    expect(adds()).toBe(1);
    expect(x.calls).toContainEqual(['git', '-C', first.dir, 'fetch', '--quiet', 'origin', 'refs/pull/5/head']);
    expect(x.calls).toContainEqual(['git', '-C', first.dir, 'reset', '--hard', '--quiet', 'FETCH_HEAD']);
    expect(x.calls.filter((c) => c[0] === 'gh')).toHaveLength(0);
    // While it runs, a second run of the same name works elsewhere.
    const other = await x.w.prepare(work(), 'o_r_5');
    expect(other.dir).not.toBe(again.dir);
  });
  // @req FR:reactor/sweep-driver/run.worktree.lock
  it('never starts a second run in the folder that a run of an earlier host still holds, and takes the folder back when that run ends', async () => {
    const x = world();
    const first = await x.w.prepare(work(), 'o_r_5');
    await first.cleanup();
    // A run that outlived its host holds the folder: the new host holds it before any run starts.
    const release = x.w.hold!(first.dir);
    const resets = () => x.calls.filter((c) => c[3] === 'reset').length;
    const other = await x.w.prepare(work(), 'o_r_5');
    expect(other.dir).not.toBe(first.dir);
    expect(resets()).toBe(0);
    // The sweep leaves a folder that is held.
    await x.w.sweep!({});
    expect(x.removed).not.toContain(first.dir);
    release();
    const again = await x.w.prepare(work(), 'o_r_5');
    expect(again.dir).toBe(first.dir);
    expect(resets()).toBe(1);
  });
  // @req FR:reactor/sweep-driver/run.worktree.lock
  it('gives two runs that start at once two folders, and one that is dirty a third', async () => {
    const x = world();
    const [a, b] = await Promise.all([x.w.prepare(work(), 'o_r_5'), x.w.prepare(work(), 'o_r_5')]);
    expect(a.dir).not.toBe(b.dir);
    await a.cleanup();
    x.dirty.add(a.dir);
    const dirtyOne = await x.w.prepare(work(), 'o_r_5');
    expect([a.dir, b.dir]).not.toContain(dirtyOne.dir);
    expect(x.calls.filter((c) => c[3] === 'reset')).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.worktree.reuse
  // @req FR:reactor/sweep-driver/run.worktree.prune
  it('holds one folder for each PR over 100 runs, and the sweep leaves no folder of a PR that is gone', async () => {
    const x = world({ open: new Set(['o/r#1', 'o/r#2', 'o/r#3']) });
    const adds = () => x.calls.filter((c) => c[3] === 'worktree' && c[4] === 'add').length;
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const n = (i % 5) + 1;
      const wt = await x.w.prepare(work({ key: `o/r#${n}` } as never), folderOf(`o/r#${n}`));
      seen.add(wt.dir);
      await wt.cleanup();
    }
    // Five PRs make five folders, however many runs they have.
    expect(seen.size).toBe(5);
    expect(adds()).toBe(5);
    const root = [...x.dirs].filter((d) => d.startsWith('/r/wt/') && d.split('/').length === 4);
    expect(root.length).toBeLessThanOrEqual(5);
    // PR 4 and 5 are not open now: the sweep removes their folders and keeps the open ones.
    await x.w.sweep?.();
    const left = [...x.dirs].filter((d) => d.startsWith('/r/wt/') && d.split('/').length === 4);
    expect(left.length).toBeLessThanOrEqual(3);
  });
  // @req FR:reactor/sweep-driver/prep.resolve.keep
  it('keeps the worktree of a resolved branch that was not pushed as it is for the rerun, with no fetch and no reset', async () => {
    const x = world();
    const first = await x.w.prepare(work({ kind: 'comment' }), 'o_r_5');
    await first.cleanup();
    x.ahead.add(first.dir);
    x.calls.length = 0;
    const again = await x.w.prepare(work({ kind: 'comment', resolved: true }), 'o_r_5');
    expect(again.dir).toBe(first.dir);
    expect(x.calls.some((c) => c[3] === 'fetch' || c[3] === 'reset')).toBe(false);
    expect(x.notes).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/run.worktree.reuse
  // @req FR:reactor/sweep-driver/run.worktree.safe
  it('does not reset a kept worktree with uncommitted or unpushed work: the run takes a new one, and History says why', async () => {
    const x = world();
    const first = await x.w.prepare(work(), 'o_r_5');
    await first.cleanup();
    x.dirty.add(first.dir);
    const second = await x.w.prepare(work(), 'o_r_5');
    expect(second.dir).not.toBe(first.dir);
    expect(x.calls.some((c) => c[3] === 'reset')).toBe(false);
    expect(x.notes).toEqual([['o/r#5', 'Reactor kept the working folder of o/r#5: it has uncommitted changes. This run uses a new one.']]);
    await second.cleanup();
    x.dirty.clear();
    x.ahead.add(first.dir);
    const third = await x.w.prepare(work(), 'o_r_5');
    expect(third.dir).not.toBe(first.dir);
    expect(x.notes[1]![1]).toMatch(/commits that are not pushed/);
  });
  // @req FR:reactor/sweep-driver/run.worktree.forced
  it('resets a kept worktree after the PR is force-pushed, and still keeps one that holds commits of its own', async () => {
    const x = world();
    const first = await x.w.prepare(work(), 'o_r_5');
    await first.cleanup();
    // The last run left the old head as it was: a force-push makes it look ahead of the new head, and it is no unsaved work.
    x.forced.add(first.dir);
    const again = await x.w.prepare(work(), 'o_r_5');
    expect(again.dir).toBe(first.dir);
    expect(x.notes).toEqual([]);
    expect(x.calls).toContainEqual(['git', '-C', first.dir, 'update-ref', expect.stringMatching(/^refs\/reactor\/head-/), 'FETCH_HEAD']);
    await again.cleanup();
    // A commit on top of the head Reactor put there is work that is not pushed.
    x.ahead.add(first.dir);
    const third = await x.w.prepare(work(), 'o_r_5');
    expect(third.dir).not.toBe(first.dir);
    expect(x.notes[0]![1]).toMatch(/commits that are not pushed/);
  });
  /**
   * @req FR:reactor/sweep-driver/run.worktree
   * @req FR:reactor/sweep-driver/run.worktree.owner
   * @req FR:reactor/sweep-driver/run.worktree.keep
   */
  it('adds a worktree of the owner checkout on a run-local branch at the PR head, and keeps both when the run ends', async () => {
    const x = world();
    const t = await x.w.prepare(work(), 'run1');
    expect(t.dir).toBe(join('/r/wt', 'run1'));
    expect(x.calls).toContainEqual(['git', '-C', x.dev, 'fetch', '--quiet', 'origin', '+refs/pull/5/head:refs/heads/reactor/run-run1']);
    expect(x.calls).toContainEqual(['git', '-C', x.dev, 'worktree', 'add', t.dir, 'reactor/run-run1']);
    await t.cleanup();
    expect(x.calls.some((c) => c[3] === 'worktree' && c[4] === 'remove')).toBe(false);
    expect(x.removed).toEqual([]);
    // The owner branches stay, and nothing changes the checkout itself.
    expect([...x.branches.get(x.dev)!].sort()).toEqual(['feature-x', 'main', 'reactor/run-run1']);
    expect(x.calls.filter((c) => c[1] === x.dev).flat().some((a) => /^(checkout|reset|clean|pull|push)$/.test(a))).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.keep
  it('removes the worktree of a status update when its run ends, as before', async () => {
    const x = world();
    const t = await x.w.prepare(work({ kind: 'update-status' }), 'status-1');
    await t.cleanup();
    expect(x.calls).toContainEqual(['git', '-C', x.dev, 'worktree', 'remove', '--force', t.dir]);
    expect(x.calls).toContainEqual(['git', '-C', x.dev, 'branch', '-D', 'reactor/run-status-1']);
  });
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('uses a cache clone when the checkout of the same name is another repo or a fork', async () => {
    const x = world({ origin: 'https://github.com/other/r.git' });
    const t = await x.w.prepare(work(), 'run3');
    const cache = join('/r/repos', 'o', 'r');
    expect(x.calls).toContainEqual(['gh', 'repo', 'clone', 'o/r', cache, '--', '--filter=blob:none', '--no-checkout']);
    expect(x.calls).toContainEqual(['git', '-C', cache, 'worktree', 'add', t.dir, 'reactor/run-run3']);
    expect(x.calls.some((c) => c.includes(x.dev) && c.includes('worktree'))).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.checkouts
  it('uses the cache clone when no checkouts folder is set, and clones it once', async () => {
    const x = world({ checkout: false });
    await x.w.prepare(work(), 'a');
    await x.w.prepare(work(), 'b');
    expect(x.calls.filter((c) => c[0] === 'gh')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.worktree
  it('fails with the cause when the PR head cannot be read, with no branch at another head', async () => {
    const x = world({ fetchFails: true });
    await expect(x.w.prepare(work(), 'run6')).rejects.toThrow(/could not check out/);
    expect(x.calls.some((c) => c[3] === 'worktree' && c[4] === 'add')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('refuses a repo name that walks out of the folders, and uses an empty folder', async () => {
    const x = world();
    const t = await x.w.prepare(work({ key: 'o/..#5' }), 'run4');
    expect(x.calls).toEqual([]);
    await t.cleanup();
    expect(x.removed).toEqual([t.dir]);
  });
  /**
   * @req FR:reactor/sweep-driver/run.worktree.orphan
   * @req FR:reactor/sweep-driver/run.worktree.merged
   * @req FR:reactor/sweep-driver/run.worktree.owner
   * @req FR:reactor/sweep-driver/run.worktree.prune
   */
  it('removes the worktrees of PRs that are gone and the orphans, keeps those of open PRs and the live run, and leaves the owner branches', async () => {
    const x = world({ open: new Set(['o/r#5']) });
    const kept = await x.w.prepare(work(), 'o_r_5');
    await kept.cleanup();
    const gone = await x.w.prepare(work({ key: 'o/r#6' }), 'o_r_6');
    await gone.cleanup();
    const live = await x.w.prepare(work({ key: 'o/r#7' }), 'o_r_7');
    // A folder an earlier build left, with no entry.
    x.dirs.add(join('/r/wt', 'dead'));
    x.files.set(join('/r/wt', 'dead', '.git'), 'gitdir: /dev/r/.git/worktrees/dead\n');
    const n = await x.w.sweep!();
    expect(n).toMatchObject({ worktrees: 2, kept: 0 });
    expect(x.removed.sort()).toEqual([gone.dir, join('/r/wt', 'dead')].sort());
    // The entries of the source repo for the removed folders are pruned too. @req FR:reactor/sweep-driver/run.worktree.prune
    expect(x.calls.some((c) => c[3] === 'worktree' && c[4] === 'prune')).toBe(true);
    expect(x.dirs.has(kept.dir)).toBe(true);
    expect(x.dirs.has(live.dir)).toBe(true);
    expect([...x.branches.get(x.dev)!].sort()).toEqual(['feature-x', 'main', 'reactor/run-o_r_5', 'reactor/run-o_r_7']);
  });
  // @req FR:reactor/sweep-driver/run.worktree.one
  // @req FR:reactor/sweep-driver/run.worktree.age
  // @req FR:reactor/sweep-driver/run.worktree.bound
  // @req FR:reactor/sweep-driver/run.worktree.clean
  it('removes leftovers of any kind or suffix, and the worktree of a PR with no run for the cleanup age, a bounded number a pass', async () => {
    const x = world({ open: new Set(['o/r#5']) });
    const one = await x.w.prepare(work(), 'o_r_5');
    await one.cleanup();
    // The names an earlier build made: a run kind, a random suffix, and a folder with no entry.
    for (const n of ['o_r_5-assist', 'o_r_5-sweep', 'o_r_5-sweep-mxz8wj58', 'o_r_5-review']) { x.dirs.add(join('/r/wt', n)); x.files.set(join('/r/wt', n, '.git'), 'gitdir: /dev/r/.git/worktrees/' + n + '\n'); }
    const first = await x.w.sweep!({ limit: 3 });
    expect(first.worktrees).toBe(3);
    expect(x.dirs.has(one.dir)).toBe(true);
    const second = await x.w.sweep!({ limit: 3 });
    expect(second.worktrees).toBe(1);
    expect(x.removed.every((d) => d.startsWith('/r/wt/'))).toBe(true);
    expect(x.removed).not.toContain(one.dir);
    // The PR with no run for the cleanup age goes too.
    x.age(8 * 86_400_000);
    expect((await x.w.sweep!()).worktrees).toBe(1);
    expect(x.dirs.has(one.dir)).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.one
  it('gives a run that cannot share the worktree of its PR a short-lived one, removed when the run ends', async () => {
    const x = world({ open: new Set(['o/r#5']) });
    const a = await x.w.prepare(work(), 'o_r_5');
    const b = await x.w.prepare(work({ kind: 'assist' }), 'o_r_5');
    expect(b.dir).not.toBe(a.dir);
    await b.cleanup();
    expect(x.dirs.has(b.dir)).toBe(false);
    expect(x.dirs.has(a.dir)).toBe(true);
    await a.cleanup();
    expect(x.dirs.has(a.dir)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.worktree.merged
  it('removes nothing by PR state while the board is not read', async () => {
    const x = world();
    const t = await x.w.prepare(work(), 'o_r_5');
    await t.cleanup();
    expect(await x.w.sweep!()).toMatchObject({ worktrees: 0 });
    expect(x.dirs.has(t.dir)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.worktree.safe
  it('skips a worktree with unsaved work, says so in History once, and never deletes it', async () => {
    const x = world({ open: new Set() });
    const t = await x.w.prepare(work(), 'o_r_5');
    await t.cleanup();
    x.dirty.add(t.dir);
    const before = x.calls.length;
    expect(await x.w.sweep!()).toMatchObject({ worktrees: 0, kept: 1 });
    // The cleanup reads local state only: no fetch, no clone. @req FR:reactor/sweep-driver/run.worktree.sweep
    expect(x.calls.slice(before).filter((c) => c[0] === 'gh' || c.includes('fetch'))).toEqual([]);
    expect(await x.w.sweep!()).toMatchObject({ worktrees: 0, kept: 1 });
    expect(x.dirs.has(t.dir)).toBe(true);
    expect(x.notes).toEqual([['o/r#5', 'Reactor kept the working folder of o/r#5: it has uncommitted changes.']]);
    x.dirty.clear();
    x.ahead.add(t.dir);
    expect(await x.w.sweep!()).toMatchObject({ worktrees: 0, kept: 1 });
    expect(x.dirs.has(t.dir)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.worktree.size
  it('trims the least recently used worktrees first past the size cap, never a live run or unsaved work', async () => {
    const x = world({ open: new Set(['o/r#5', 'o/r#6', 'o/r#7', 'o/r#8']), capGB: 1, disk: { total: 3 * 1024 * 1024, '/r/wt/o_r_5': 1024 * 1024, '/r/wt/o_r_6': 1024 * 1024, '/r/wt/o_r_7': 1024 * 1024, '/r/wt/o_r_8': 1024 * 1024 } });
    const make = async (id: string, n: number) => { const w = await x.w.prepare(work({ key: `o/r#${n}` }), id); await w.cleanup(); return w; };
    const a = await make('o_r_5', 5); const b = await make('o_r_6', 6); const c = await make('o_r_7', 7);
    const live = await x.w.prepare(work({ key: 'o/r#8' }), 'o_r_8');
    x.dirty.add(b.dir);
    const n = await x.w.sweep!();
    // a is the oldest and goes; b has unsaved work and stays; c goes next, and the total reaches the cap; the live run stays.
    expect(x.dirs.has(a.dir)).toBe(false);
    expect(x.dirs.has(b.dir)).toBe(true);
    expect(x.dirs.has(c.dir)).toBe(false);
    expect(x.dirs.has(live.dir)).toBe(true);
    expect(n).toMatchObject({ worktrees: 2, kept: 1 });
  });
  // @req FR:reactor/sweep-driver/view.workspace
  // @req FR:reactor/sweep-driver/monitor.volume
  it('answers the workspace numbers with the root as a home-relative path, read at most once a minute', async () => {
    const x = world();
    await x.w.prepare(work(), 'one');
    x.files.set('/r/sources.json', JSON.stringify([x.dev]));
    // The size of the worktrees and the limit that trims them show beside the disk use. @req FR:reactor/sweep-driver/monitor.worktrees
    expect(await x.w.stats!()).toEqual({ root: '/r/wt', worktrees: 1, branches: 1, diskMB: 4, worktreeMB: 2, limitGB: 20, volume: { usedMB: 400_000, totalMB: 1_000_000 } });
    // A tree of more than SHALLOW_AT folders is counted, never sized. @req FR:reactor/sweep-driver/monitor.storage.shallow
    for (let i = 0; i < SHALLOW_AT + 1; i++) x.dirs.add(`/r/wt/extra_${i}`);
    x.age(STATS_MS + 1);
    const big = await x.w.stats!();
    expect(big.shallow).toBe(true);
    expect(big.worktreeMB).toBeUndefined();
    expect(big.worktrees).toBeGreaterThan(SHALLOW_AT);
    // A change of the limit shows at once, not after the minute of the cache. @req FR:reactor/sweep-driver/monitor.worktrees.fresh
    expect(worktreeCapGB({ 'queue.agent.worktreeGB': '40' })).toBe(40);
    expect(worktreeCapGB({ 'queue.agent.worktreeGB': '0' })).toBe(20);
    expect(tilde(join(homedir(), '.xe', 'reactor', 'worktrees'))).toBe(join('~', '.xe', 'reactor', 'worktrees'));
  });
  // @req FR:reactor/sweep-driver/run.worktree.orphan
  // @req FR:reactor/sweep-driver/run.worktree.os
  it('finds the source repo of a worktree from its .git file', () => {
    expect(sourceOf('gitdir: /dev/r/.git/worktrees/run1\n')).toBe(join('/dev', 'r'));
    expect(sourceOf('nonsense')).toBeUndefined();
    // Windows writes the gitdir with forward or back slashes.
    expect(sourceOf('gitdir: C:/dev/r/.git/worktrees/run1', win32)).toBe('C:\\dev\\r');
    expect(sourceOf('gitdir: C:\\dev\\r\\.git\\worktrees\\run1', win32)).toBe('C:\\dev\\r');
    expect(tilde('C:\\Users\\me\\.xe\\reactor\\worktrees', 'C:\\Users\\me', win32)).toBe('~\\.xe\\reactor\\worktrees');
  });
});

describe('dispatcher claim and finish', () => {
  const make = () => createDispatcher({ file: join(mkdtempSync(join(tmpdir(), 'reactor-claim-')), 'd.json'), now: () => new Date('2026-12-17T10:00:00Z') });
  // @req FR:reactor/sweep-driver/run.claim
  it('claims a queued request once', () => {
    const d = make();
    const r = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    expect(d.claim(r.id)).toBe(true);
    expect(d.claim(r.id)).toBe(false);
    expect(d.list()[0]!.status).toBe('claimed');
  });
  // @req FR:reactor/sweep-driver/run.output
  it('finishes a claimed request, and leaves a cancelled one cancelled', () => {
    const d = make();
    const r = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    d.claim(r.id);
    d.cancel('o/r#1', 'sweep');
    d.finish(r.id, 'done');
    expect(d.list()[0]!.status).toBe('cancelled');
    const q = d.dispatch({ key: 'o/r#2', kind: 'sweep', repoClass: 'other' });
    d.claim(q.id);
    d.finish(q.id, 'done');
    expect(d.list().find((x) => x.id === q.id)!.status).toBe('done');
  });
  // @req FR:reactor/sweep-driver/run.claim.reconcile
  it('returns claimed requests without a live run to queued', () => {
    const d = make();
    const a = d.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'other' });
    const b = d.dispatch({ key: 'o/r#2', kind: 'sweep', repoClass: 'other' });
    d.claim(a.id); d.claim(b.id);
    expect(d.reclaim(new Set([b.id]))).toEqual([a.id]);
    expect(d.list().map((x) => x.status)).toEqual(['queued', 'claimed']);
  });
});

describe('context and status in the ui executor', () => {
  /**
   * @req FR:reactor/sweep-driver/context.prompt
   * @req FR:reactor/sweep-driver/context.resume
   * @req FR:reactor/sweep-driver/context.write
   */
  it('keeps the context out of the prompt, resumes the session, and answers the report and the session id', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'Did it', sessionId: 'sess-7654321' } });
    const out = await exec([c.r]).run(work({ context: { decisions: ['Keep X'], threads: [], lastReport: 'Earlier', followups: ['Do Y'] }, resume: 'sess-1234567' }), ctx().c);
    expect(out).toEqual({ status: 'done', report: 'Did it', sessionId: 'sess-7654321' });
    expect(c.specs[0]!.resume).toBe('sess-1234567');
    expect(c.specs[0]!.prompt).not.toMatch(/Keep X|Earlier|Do Y/);
  });
  // @req FR:reactor/sweep-driver/context.resume.fallback
  // @req FR:reactor/sweep-driver/context.resume.lost
  it('starts a new session when the resume fails, as a warning and not a failure', async () => {
    const specs: LaunchSpec[] = [];
    const r: Runner = { name: 'cli', ownFolder: false, canLaunch: () => true, launch: async (s) => { specs.push(s); return { done: Promise.resolve(s.resume ? { ok: false, resumeFailed: true } : { ok: true }) as Promise<RunResult>, cancel: () => undefined }; } };
    const x = ctx();
    expect(await exec([r]).run(work({ resume: 'gone-1234567' }), x.c)).toEqual({ status: 'done', warning: 'The saved session of o / r 5 was not found. A new session started.' });
    expect(specs.map((s) => s.resume)).toEqual(['gone-1234567', undefined]);
    // Each launch says its own command line.
    expect(x.spawned.map((s) => s.command)).toEqual(['/catalyst:pr-sweep 5', '/catalyst:pr-sweep 5']);
  });
  // @req FR:reactor/sweep-driver/context.resume.check
  it('starts a new session at once, with no warning, when Claude Code no longer keeps the saved session', async () => {
    const c = fakeRunner('cli', { result: { ok: true } });
    const logs: [string, Record<string, unknown>][] = [];
    const asked: [string, string][] = [];
    expect(await exec([c.r], { sessionKnown: (id, cwd) => { asked.push([id, cwd]); return false; }, log: (e, f) => logs.push([e, f]) }).run(work({ resume: 'gone-1234567' }), ctx().c)).toEqual({ status: 'done' });
    // One launch, with no resume: no failed round trip. It asks for the working folder of the run.
    expect(c.specs.map((s) => s.resume)).toEqual([undefined]);
    expect(asked).toEqual([['gone-1234567', '/w/1']]);
    expect(logs).toContainEqual(['driver.resume-missing', { key: 'o/r#5', message: 'Saved session not found, starting a new one' }]);
  });
  // @req FR:reactor/sweep-driver/context.resume.check
  it('finds a saved session only in the project folder of the working folder, as claude --resume does', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-cc-'));
    mkdirSync(join(dir, 'projects', '-w-o-r-5-sweep'), { recursive: true });
    writeFileSync(join(dir, 'projects', '-w-o-r-5-sweep', 'sess-1234567.jsonl'), '{}\n');
    const known = savedSession({ CLAUDE_CONFIG_DIR: dir });
    expect(projectName('/w/o_r_5-sweep')).toBe('-w-o-r-5-sweep');
    expect(known('sess-1234567', '/w/o_r_5-sweep')).toBe(true);
    // The same session from another folder is not found.
    expect(known('sess-1234567', '/w/o_r_5-sweep-mxt7q87s')).toBe(false);
    expect(known('sess-7654321', '/w/o_r_5-sweep')).toBe(false);
    expect(known('../x', '/w/o_r_5-sweep')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/run.worktree.stable
  // @req FR:reactor/sweep-driver/run.worktree.one
  it('names the one worktree of a PR the same for every kind of run, and a status update apart', () => {
    expect(stableFolder(work())).toBe('o_r_5');
    expect(stableFolder(work({ kind: 'review', id: 'q9' }))).toBe('o_r_5');
    expect(stableFolder(work({ kind: 'comment' }))).toBe('o_r_5');
    expect(stableFolder(work({ kind: 'update-status', id: 'status:o/r#5' }))).toMatch(/^status_o_r_5-[a-z0-9]+$/);
  });
  /**
   * @req FR:reactor/sweep-driver/status.run
   * @req FR:reactor/sweep-driver/status.merge
   */
  it('updates a stale status with npx catalyst pr in a worktree, with no agent and no merge step', async () => {
    cleaned = 0;
    const calls: { cmd: string; args: string[]; cwd: string }[] = [];
    const merged: string[] = [];
    const merge = () => ({ facts: async () => ({ labels: [] }), autopilotLabel: 'Autopilot', run: async (cmd: string) => { merged.push(cmd); return { code: 0, out: '' }; }, log: () => undefined });
    const c = fakeRunner('cli', { result: { ok: true } });
    const run = (code: number) => exec([c.r], { merge, deps: createDeps({ exists: (p) => p.endsWith('/.bin/catalyst'), version: () => '1.0.0', stamp: () => 's' }), exec: asOwner(async (cmd, args, o) => { if (args.includes('--help')) return { code: 0, out: 'Commands:\n  pr  Update a PR' }; if (args.includes('--version')) return { code: 0, out: '1.0.0' }; calls.push({ cmd, args, cwd: o.cwd }); return cmd === 'npm' ? { code: 0, out: '' } : { code, out: 'line 1\nLabels updated.' }; }) }).run(work({ kind: 'update-status' }), ctx().c);
    expect(await run(0)).toEqual({ status: 'done', exitCode: 0, report: 'line 1 Labels updated.' });
    // The install of the repo runs first, in the same folder, and npx runs only the copy it installed. @req FR:reactor/sweep-driver/status.deps
    expect(calls).toEqual([{ cmd: 'npm', args: ['install', '--ignore-scripts'], cwd: '/w/1' }, { cmd: 'npx', args: ['--no', 'catalyst', 'pr', '5'], cwd: '/w/1' }]);
    expect(c.specs).toHaveLength(0);
    expect(merged).toEqual([]);
    expect(cleaned).toBe(1);
    expect(await run(2)).toMatchObject({ status: 'failed', retryable: false, error: 'catalyst pr 5 did not finish.' });
  });
  /** @req FR:reactor/sweep-driver/status.history.plain */
  it.each([
    ['an uncaught exception, with no clear cause', 'Reading PR 5...\n/x/node_modules/@xerilium/catalyst/dist/cli.js:812\n      throw new Error(`gh api failed`);\n            ^\n\nError: gh api failed: HTTP 502 Bad Gateway\n    at run (/x/cli.js:812:13)\n    at process.processTicksAndRejections (node:internal/process/task_queues:105:5) {\n  code: 1\n}\n\nNode.js v22.17.0', 'catalyst pr 5 did not finish.', true],
    ['only the tail of the crash', '}\nNode.js v22.17.0', 'catalyst pr 5 did not finish.', true],
    ['a module that does not load from the npx cache', "Error: Cannot find module 'rxjs'\nRequire stack:\n- ~/.npm/_npx/def969c3d66426be/node_modules/inquirer/lib/x.js", 'Catalyst is not installed in o/r.', false],
    ['a registry it cannot reach', 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed', 'Reactor could not reach the package registry. Check your network.', false],
  ])('says the cause of %s only when the output shows it, and writes the whole output to the log', async (_, out, error, crash) => {
    const logs: { e: string; f: Record<string, unknown> }[] = [];
    const merge = () => ({ facts: async () => ({ labels: [] }), autopilotLabel: 'Autopilot', run: async () => ({ code: 0, out: '' }), log: () => undefined });
    const res = await exec([fakeRunner('cli', { result: { ok: true } }).r], { merge, deps: createDeps({ exists: (p) => p.endsWith('/.bin/catalyst'), version: () => '1.0.0', stamp: () => 's' }), log: (e, f) => logs.push({ e, f }), exec: asOwner(async (cmd, args) => (args.includes('--help') ? { code: 0, out: 'Commands:\n  pr  Update a PR' } : cmd === 'npm' || args.includes('--version') ? { code: 0, out: '1.0.0' } : { code: 1, out })) }).run(work({ kind: 'update-status' }), ctx().c);
    expect(res).toEqual({ status: 'failed', exitCode: 1, error, retryable: false, output: out });
    expect((res as { error: string }).error).not.toMatch(/Node\.js v|\bat run\b|}/);
    expect(logs).toContainEqual({ e: 'status.failed', f: { key: expect.any(String), code: 1, crashed: crash, argv: expect.stringContaining('catalyst'), output: out } });
  });
});

describe('Catalyst of the repo before any command or session', () => {
  /** A worktree with no node_modules, the way a fresh worktree of a pnpm workspace looks. */
  const tree = (says: string, over: { version?: string | undefined } = {}) => {
    const calls: string[] = [];
    const run = async (cmd: string, args: string[]) => { calls.push([cmd, ...args].join(' ')); return args.includes('--version') ? { code: 0, out: says } : args.includes('--help') ? { code: 0, out: 'Commands:\n  pr  Update a PR' } : { code: 0, out: 'done' }; };
    const deps = createDeps({ exists: (p) => p.endsWith('pnpm-lock.yaml') || p.endsWith('/.bin/catalyst'), platform: 'darwin', version: () => ('version' in over ? over.version : '0.4.1'), stamp: () => 's', identify: () => ({ ours: says === '0.4.1' ? true : false, at: '/x/node_modules/other/cli.js' }) });
    return { calls, run, deps };
  };
  /** @req FR:reactor/sweep-driver/status.deps.command */
  it('never runs catalyst pr when the installed Catalyst lists no pr command, for a status update or the merge step', async () => {
    const t = tree('0.4.1');
    const old = async (cmd: string, args: string[]) => { t.calls.push([cmd, ...args].join(' ')); return args[0] === 'install' ? { code: 0, out: '' } : args.includes('--version') ? { code: 0, out: '0.4.1' } : args.includes('--help') ? { code: 0, out: 'Commands:\n  init  Set up' } : { code: 1, out: "error: too many arguments. Expected 0 arguments but got 2." }; };
    const res = await exec([fakeRunner('cli').r], { deps: t.deps, exec: asOwner(old) }).run(work({ kind: 'update-status', key: 'o/r#918' }), ctx().c);
    expect(res).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('Reactor\'s own Catalyst is not available. Update or reinstall Reactor.') });
    expect(res).not.toHaveProperty('noCatalyst');
    expect(t.calls.some((c) => c.endsWith('catalyst pr 918'))).toBe(false);
  });
  /** @req FR:reactor/sweep-driver/status.enobufs */
  it('with no Catalyst of Reactor, says Catalyst 0.4.2 or later is needed when catalyst pr overflows the output buffer, with no raw error as the message', async () => {
    const t = tree('0.4.1');
    const run = async (cmd: string, args: string[]) => args.includes('pr') ? { code: 1, out: 'ERROR: spawnSync gh ENOBUFS' } : t.run(cmd, args);
    const res = await exec([fakeRunner('cli').r], { deps: t.deps, exec: asOwner(run) }).run(work({ kind: 'update-status', key: 'o/r#1240' }), ctx().c);
    expect(res).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('Catalyst 0.4.2 or later') });
    expect(res).not.toHaveProperty('noCatalyst');
    expect(res.error).not.toContain('ENOBUFS');
  });
  /** @req FR:reactor/sweep-driver/status.deps.own */
  it.each([
    ['declares no Catalyst', false, '0.4.1', '0.4.1', 'Commands:\n  pr  Update a PR', 0],
    ['declares one that is not installed', true, undefined, '0.4.1', 'Commands:\n  pr  Update a PR', 1],
    ['has one with no pr command', true, '0.4.1', '0.4.1', 'Commands:\n  init  Set up', 1],
    ['has another package as catalyst', true, '0.4.1', '1.3.0', 'Commands:\n  pr  Update a PR', 1],
  ])('runs catalyst pr of Reactor for a repo that %s, with no notice', async (_n, declares, version, says, help, installs) => {
    const t = tree(says, { version });
    const run = async (cmd: string, args: string[]) => (args.includes('--help') ? { code: 0, out: help } : t.run(cmd, args));
    const res = await exec([fakeRunner('cli').r], { deps: t.deps, exec: asOwner(run), declares: () => declares, bundled: () => ({ bin: '/reactor/catalyst.js' }) }).run(work({ kind: 'update-status', key: 'o/r#918' }), ctx().c);
    expect(res).toMatchObject({ status: 'done' });
    expect(res).not.toHaveProperty('noCatalyst');
    expect(t.calls.at(-1)).toBe('node /reactor/catalyst.js pr 918');
    expect(t.calls.filter((c) => c.startsWith('pnpm install'))).toHaveLength(installs);
  });
  /** @req FR:reactor/sweep-driver/status.enobufs */
  it('runs catalyst pr again with the one of Reactor when the one of the repo overflows the output buffer', async () => {
    const t = tree('0.4.1');
    const run = async (cmd: string, args: string[]) => (cmd === 'pnpm' && args.includes('pr') ? { code: 1, out: 'ERROR: spawnSync gh ENOBUFS' } : t.run(cmd, args));
    const res = await exec([fakeRunner('cli').r], { deps: t.deps, exec: asOwner(run), declares: () => true, bundled: () => ({ bin: '/reactor/catalyst.js' }) }).run(work({ kind: 'update-status', key: 'o/r#1240' }), ctx().c);
    expect(res).toMatchObject({ status: 'done' });
    expect(t.calls.at(-1)).toBe('node /reactor/catalyst.js pr 1240');
  });
  /** @req FR:reactor/sweep-driver/status.deps.own */
  it('starts a session in a repo with no installed Catalyst when Reactor has its own', async () => {
    const t = tree('0.4.1', { version: undefined });
    const c = fakeRunner('cli', { result: { ok: true } });
    const res = await exec([c.r], { deps: t.deps, exec: asOwner(t.run), bundled: () => ({ bin: '/reactor/catalyst.js' }) }).run(work({ kind: 'review' }), ctx().c);
    expect(res).toMatchObject({ status: 'done' });
    expect(c.specs).toHaveLength(1);
  });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('installs, then checks the version, then runs catalyst pr, for a status update', async () => {
    const t = tree('0.4.1');
    const res = await exec([fakeRunner('cli').r], { deps: t.deps, exec: asOwner(t.run) }).run(work({ kind: 'update-status', key: 'o/r#918' }), ctx().c);
    expect(res).toMatchObject({ status: 'done' });
    expect(t.calls).toEqual(['pnpm install --ignore-scripts', 'pnpm exec catalyst --version', 'pnpm exec catalyst --help', 'pnpm exec catalyst pr 918']);
  });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('runs no catalyst pr and no session when another package answers or no copy is installed', async () => {
    for (const [says, version, why] of [['1.3.0', '0.4.1', 'comes from another package'], ['0.4.1', undefined, 'is not installed']] as const) {
      const t = tree(says, { version });
      const c = fakeRunner('cli', { result: { ok: true } });
      const st = await exec([c.r], { deps: t.deps, exec: asOwner(t.run) }).run(work({ kind: 'update-status', key: 'o/r#918' }), ctx().c);
      expect(st).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining(why) });
      expect(t.calls.some((x) => x.endsWith('pr 918'))).toBe(false);
      const t2 = tree(says, { version });
      const rev = await exec([c.r], { deps: t2.deps, exec: asOwner(t2.run) }).run(work({ kind: 'review' }), ctx().c);
      expect(rev).toMatchObject({ status: 'failed', error: expect.stringContaining(why) });
      expect(c.specs).toHaveLength(0);
    }
  });
  /** @req FR:reactor/sweep-driver/status.deps.version */
  it('starts a local session only after the install and the version check pass', async () => {
    const t = tree('0.4.1');
    const c = fakeRunner('cli', { result: { ok: true } });
    expect(await exec([c.r], { deps: t.deps, exec: asOwner(t.run) }).run(work({ kind: 'review' }), ctx().c)).toMatchObject({ status: 'done' });
    expect(t.calls.filter((c) => !c.startsWith('gh pr view'))).toEqual(['pnpm install --ignore-scripts', 'pnpm exec catalyst --version']);
    expect(c.specs).toHaveLength(1);
  });
});

describe('model and effort of a local run', () => {
  /** @req FR:reactor/sweep-driver/settings.card.model */
  it('picks the one of the action, else the global one, else none, and ignores a saved value that is not valid', () => {
    const v = { 'queue.agent.model': 'sonnet', 'queue.agent.effort': 'high', 'queue.agent.model.review': 'opus', 'queue.agent.effort.sweep': 'bad value' };
    expect(agentChoice(v, 'review')).toEqual({ model: 'opus', effort: 'high' });
    expect(agentChoice(v, 'sweep')).toEqual({ model: 'sonnet', effort: 'high' });
    expect(agentChoice(v, 'assist')).toEqual({ model: 'sonnet', effort: 'high' });
    expect(agentChoice({}, 'review')).toEqual({});
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  /** @req FR:reactor/sweep-driver/registry.record.with */
  it('gives the exact program and arguments of the run, with no prompt and no hook text, and never the same text as the command', async () => {
    const child = fakeChild();
    const r = cliRunner({ spawn: (() => { setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    const h = await r.launch({ ...spec(), settings: '{"hooks":{"x":1}}', resume: 'sess-1234567', model: 'opus' });
    expect(h.ranWith).toBe('claude -p --output-format stream-json --verbose --model opus --allowedTools Read,Bash(ls:*) --disallowedTools Bash(gh pr merge:*) --settings <hook> --resume sess-1234567');
    expect(h.ranWith).not.toContain('SECRET PROMPT');
    /** @req FR:reactor/sweep-driver/registry.record.with */
    expect(h.ranArgs?.join(' ')).toBe(h.ranWith);
    expect(h.ranArgs).toContain('Bash(gh pr merge:*)');
  });
  /** @req FR:reactor/sweep-driver/settings.card.model */
  // @req FR:reactor/sweep-driver/registry.record.model
  it('passes --model and --effort to claude only when set, logs them, and records them on the run', async () => {
    const child = fakeChild();
    let seen: string[] = [];
    const r = cliRunner({ spawn: ((_c: string, args: string[]) => { seen = args; setTimeout(() => child.emit('spawn'), 0); return child; }) as never, platform: 'darwin' });
    await r.launch({ ...spec(), model: 'opus', effort: 'max' });
    expect(seen).toEqual(expect.arrayContaining(['--model', 'opus', '--effort', 'max']));
    await r.launch(spec());
    expect(seen).not.toContain('--model');
    const logs: string[] = [];
    const c = fakeRunner('cli', { result: { ok: true } });
    const cx = ctx();
    await exec([c.r], { agent: () => ({ model: 'haiku', effort: 'low' }), log: (e, f) => logs.push(`${e} ${JSON.stringify(f)}`) }).run(work(), cx.c);
    expect(c.specs[0]).toMatchObject({ model: 'haiku', effort: 'low' });
    expect(logs).toContainEqual(expect.stringContaining('driver.agent'));
    expect(cx.spawned[0]).toMatchObject({ model: 'haiku', effort: 'low' });
  });
});

describe('PR prep in the ui executor', () => {
  // @req FR:reactor/sweep-driver/github.calls
  it('reads the signed-in user and the default branch once for two runs, not at each run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-prep-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.3.3' } }));
    const gh: string[] = [];
    const run = async (cmd: string, args: string[]) => {
      if (cmd === 'gh') gh.push(args[0]!);
      if (args.includes('--version')) return { code: 0, out: '1.0.0' };
      if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
      if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
      if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'xe/b', baseRefName: 'dev', isCrossRepository: false, author: { login: 'me' } }) };
      return { code: 0, out: '' };
    };
    const wt = { prepare: async () => ({ dir, cleanup: async () => undefined }) };
    const ex = exec([fakeRunner('cli', { result: { ok: true } }).r], { worktrees: wt, prepBranch: true, canPush: () => false, exec: run, deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) });
    await ex.run(work(), ctx().c);
    await ex.run(work(), ctx().c);
    expect(gh.filter((x) => x === 'api')).toHaveLength(1);
    expect(gh.filter((x) => x === 'repo')).toHaveLength(1);
    // The PR itself is read at each run.
    expect(gh.filter((x) => x === 'pr')).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/run.bypass.owner
  it('skips the permission prompt only on a PR the owner wrote in the repo itself, and keeps the allow list for any other PR', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-own-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.3.3' } }));
    const bypassFor = async (author: string, cross: boolean, bot = false, taken = false) => {
      const run = async (cmd: string, args: string[]) => {
        if (args.includes('--version')) return { code: 0, out: '1.0.0' };
        if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
        if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
        if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'xe/b', baseRefName: 'dev', isCrossRepository: cross, author: { login: author, is_bot: bot } }) };
        return { code: 0, out: '' };
      };
      const c = fakeRunner('cli', { result: { ok: true } });
      const ex = exec([c.r], { worktrees: { prepare: async () => ({ dir, cleanup: async () => undefined }) }, canPush: () => false, takenOver: () => taken, exec: run, deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) });
      await ex.run(work(), ctx().c);
      seen.push(c.specs[0]!.env?.REACTOR_DEFAULT_BRANCH);
      return c.specs[0]!.bypass;
    };
    const seen: (string | undefined)[] = [];
    expect(await bypassFor('me', false)).toBe(true);
    // The guard hook learns the real default branch of the repo. @req FR:reactor/sweep-driver/switch.never.hook.hardening
    expect(seen[0]).toBe('dev');
    expect(await bypassFor('someone', false)).toBeUndefined();
    expect(await bypassFor('me', true)).toBeUndefined();
    // A bot PR the owner took over is theirs to push to. @req FR:reactor/sweep-driver/prep.push.takeover
    expect(await bypassFor('app/dependabot', false, true, true)).toBe(true);
    expect(await bypassFor('app/dependabot', false, true)).toBeUndefined();
    // A PR of a person the owner took over is trusted too, and a fork never is. @req FR:reactor/sweep-driver/switch.untrusted.takeover
    expect(await bypassFor('someone', false, false, true)).toBe(true);
    expect(await bypassFor('someone', true, false, true)).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/prep.order
  it('rebases a branch with an old Catalyst before the session starts, and stops the run with the conflict files when the rebase conflicts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-prep-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.3.3' } }));
    const order: string[] = [];
    const run = (conflict: boolean, opts: { author?: string } = {}) => async (cmd: string, args: string[]) => {
      const a = args[0] === '-C' ? args.slice(2) : args;
      order.push(cmd === 'git' ? `git ${a[0]}` : cmd);
      if (args.includes('--version')) return { code: 0, out: '1.0.0' };
      if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
      if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
      if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'xe/b', baseRefName: 'dev', isCrossRepository: false, author: { login: opts.author ?? 'me' } }) };
      if (a[0] === 'show') return { code: 0, out: JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.4.1' } }) };
      if (a[0] === 'rebase' && a[1] !== '--abort') return { code: conflict ? 1 : 0, out: '' };
      if (a[0] === 'diff') return { code: 0, out: 'a.ts\n' };
      return { code: 0, out: '' };
    };
    const ok = fakeRunner('cli', { result: { ok: true } });
    const wt = { prepare: async () => ({ dir, cleanup: async () => undefined }) };
    const good = await exec([ok.r], { worktrees: wt, prepBranch: true, canPush: () => true, exec: run(false), deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) }).run(work(), ctx().c);
    expect(good.status).toBe('done');
    expect(order.slice(0, 5)).toEqual(['gh', 'gh', 'gh', 'git fetch', 'git show']);
    // The branch is the user's own and the push is on by default: it pushes with a lease. Another person's PR stays local.
    expect(order).toContain('git push');
    order.length = 0;
    await exec([fakeRunner('cli', { result: { ok: true } }).r], { worktrees: wt, prepBranch: true, canPush: () => true, exec: run(false, { author: 'someone' }), deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) }).run(work(), ctx().c);
    expect(order).not.toContain('git push');
    expect(ok.specs).toHaveLength(1);
    const bad = fakeRunner('cli', { result: { ok: true } });
    const hist: { action: string; outcome: string; cause?: string }[] = [];
    const stopped = await exec([bad.r], { worktrees: wt, prepBranch: true, history: (e) => { hist.push({ action: e.action, outcome: e.outcome, ...(e.cause ? { cause: e.cause } : {}) }); }, exec: run(true), deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) }).run(work(), ctx().c);
    expect(stopped).toMatchObject({ status: 'failed', noRetry: true, error: expect.stringContaining('conflicts in a.ts') });
    expect(bad.specs).toHaveLength(0);
    // @req FR:reactor/sweep-driver/context.history.complete
    expect(hist).toEqual([{ action: 'rebase', outcome: 'failed', cause: expect.stringContaining('conflicts in a.ts') }]);
  });
});

describe('the tools of a run in its own folder', () => {
  // @req FR:reactor/sweep-driver/switch.worktree
  it('lets a resolve, assist, or comment run use any command and any file of its folder, .claude and .xe too, with the deny list kept', async () => {
    for (const w of [work({ kind: 'assist' }), work({ kind: 'comment', comment: 'x' }), work({ kind: 'assist', resolve: ['a.ts'] })]) {
      const c = fakeRunner('cli', { result: { ok: true } });
      await exec([c.r]).run(w, ctx().c);
      const spec = c.specs[0]!;
      expect(spec.allow).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write', 'MultiEdit']));
      expect(spec.bypass).toBe(true);
      expect(spec.deny).toContain('Bash(gh pr merge:*)');
      expect(spec.deny).not.toContain('Bash');
    }
  });
  // @req FR:reactor/sweep-driver/run.allow.default
  it('lets every PR run, a review and a sweep too, use any command with the deny list and the hook kept, so gh api and compound commands run', async () => {
    for (const w of [work({ kind: 'review' }), work({ kind: 'sweep' })]) {
      const c = fakeRunner('cli', { result: { ok: true } });
      await exec([c.r]).run(w, ctx().c);
      expect(c.specs[0]!.bypass).toBe(true);
      expect(c.specs[0]!.allow).toEqual(expect.arrayContaining(['Bash', 'Edit']));
      expect(c.specs[0]!.deny).toContain('Bash(gh pr merge:*)');
      expect(c.specs[0]!.deny).not.toContain('Bash');
    }
  });
  // @req FR:reactor/sweep-driver/run.prompt.noask
  it('adds no rule about permissions to the prompt: Catalyst owns it', async () => {
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r]).run(work({ kind: 'sweep' }), ctx().c);
    expect(c.specs[0]!.prompt).not.toMatch(/permission/);
  });
  // @req FR:reactor/sweep-driver/run.blocker
  it('ends a run whose report names its blocker as failed with no retry, and no doctor', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'Could not sign in.\nREACTOR-BLOCKER-JSON: {"type":"needs-owner","steps":["Sign in to the portal"]}' } });
    const out = await exec([c.r]).run(work({ kind: 'sweep' }), ctx().c);
    expect(out).toMatchObject({ status: 'failed', noRetry: true, blocker: { type: 'needs-owner', steps: ['Sign in to the portal'] } });
    expect(out).not.toHaveProperty('refused');
  });
  // @req FR:reactor/sweep-driver/run.wait
  it('ends a run that only waits for another as done, with what it waits for', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'Could not sign in.\nREACTOR-BLOCKER-JSON: {"type":"waiting","steps":["the CI checks"]}' } });
    const out = await exec([c.r]).run(work({ kind: 'sweep' }), ctx().c);
    expect(out).toMatchObject({ status: 'done', waits: ['the CI checks'] });
    expect(out).not.toHaveProperty('blocker');
    expect(out).not.toHaveProperty('refused');
  });
  // @req FR:reactor/sweep-driver/run.refused.complaint
  it('treats a report that complains of a blocked permission as a fault of Reactor, never a question of the owner', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'I cannot resolve the 6 review threads because gh api is blocked here; allow gh api or resolve them yourself.', refused: [{ tool: 'Bash', command: 'gh api graphql' }] } });
    const out = await exec([c.r]).run(work({ kind: 'sweep' }), ctx().c);
    expect(out).toMatchObject({ status: 'failed', noRetry: true, refused: [expect.objectContaining({ tool: 'Bash' })] });
    expect(out.error).toContain('does not give');
  });
  // @req FR:reactor/sweep-driver/doctor.known
  it('adds what the doctor allowed for this install to every run, and the bypass with it', async () => {
    const c = fakeRunner('cli', { result: { ok: true } });
    await exec([c.r], { runtime: () => ({ allow: ['Edit'], bypass: true }) }).run(work({ kind: 'review' }), ctx().c);
    expect(c.specs[0]!.allow).toContain('Edit');
    expect(c.specs[0]!.bypass).toBe(true);
  });
  // @req FR:reactor/sweep-driver/doctor.ai
  it('starts the doctor session with the read tools only, in the folder it is given, and no bypass', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'REACTOR-VERDICT-JSON: {}' } });
    const out = await exec([c.r], { runtime: () => ({ allow: ['Bash'], bypass: true }) }).doctor!('look', '/home/x/.xe/reactor', new AbortController().signal);
    expect(out).toMatchObject({ status: 'done', report: 'REACTOR-VERDICT-JSON: {}' });
    expect(c.specs[0]!.allow).toEqual(['Read', 'Grep', 'Glob']);
    expect(c.specs[0]!.deny).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']));
    expect(c.specs[0]!.bypass).toBeUndefined();
    expect(c.specs[0]!.cwd).toBe('/home/x/.xe/reactor');
  });
});

describe('a resolve run is done only when the branch rebases clean', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-res-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.4.1' } }));
  const wt = { prepare: async () => ({ dir, cleanup: async () => undefined }) };
  const make = (o: { rebase?: number; push?: number; author?: string; dirty?: boolean } = {}) => {
    const calls: string[][] = [];
    const run = async (cmd: string, args: string[]) => {
      const a = args[0] === '-C' ? args.slice(2) : args;
      calls.push([cmd, ...a]);
      if (args.includes('--version')) return { code: 0, out: '1.0.0' };
      if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
      if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
      if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'xe/b', baseRefName: 'dev', isCrossRepository: false, author: { login: o.author ?? 'me' } }) };
      if (a[0] === 'status') return { code: 0, out: o.dirty ? ' M a.ts\n' : '' };
      if (a[0] === 'rebase' && a[1] !== '--abort') return { code: o.rebase ?? 0, out: '' };
      if (a[0] === 'diff') return { code: 0, out: 'a.ts\nb.ts\n' };
      if (a[0] === 'push') return { code: o.push ?? 0, out: '' };
      return { code: 0, out: '' };
    };
    const r = fakeRunner('cli', { result: { ok: true } });
    const ex = exec([r.r], { worktrees: wt, prepBranch: true, canPush: () => true, exec: run, deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) });
    return { calls, r, ex };
  };
  const resolve = () => work({ id: 'resolve:o/r#5', kind: 'assist', resolve: ['a.ts'], command: undefined });
  // @req FR:reactor/sweep-driver/prep.resolve.verify
  it('is done after a fresh rebase of the branch is clean and Reactor pushed it with a lease; the session may rebase but never pushes', async () => {
    const m = make();
    const out = await m.ex.run(resolve(), ctx().c);
    expect(out).toMatchObject({ status: 'done' });
    expect(out.kept).toBeUndefined();
    expect(m.calls).toContainEqual(['git', 'rebase', 'origin/dev']);
    expect(m.calls).toContainEqual(['git', 'push', '--force-with-lease', 'origin', 'HEAD:xe/b']);
    expect(m.r.specs[0]!.allow).toEqual(expect.arrayContaining(['Bash(git rebase:*)', 'Bash(git rm:*)', 'Bash(git restore:*)']));
    expect(m.r.specs[0]!.prompt).not.toMatch(/--force-with-lease/);
  });
  // @req FR:reactor/sweep-driver/prep.resolve.verify
  it('fails the resolve run, with the files, when the rebase still conflicts, when the folder has uncommitted changes, or when the push fails', async () => {
    const conflict = await make({ rebase: 1 }).ex.run(resolve(), ctx().c);
    expect(conflict).toMatchObject({ status: 'failed', error: expect.stringContaining('conflicts in a.ts, b.ts') });
    const dirty = await make({ dirty: true }).ex.run(resolve(), ctx().c);
    expect(dirty).toMatchObject({ status: 'failed', error: expect.stringContaining('uncommitted') });
    const m = make({ push: 1 });
    expect(await m.ex.run(resolve(), ctx().c)).toMatchObject({ status: 'failed', error: expect.stringContaining('push') });
  });
  // @req FR:reactor/sweep-driver/prep.resolve.keep
  it('is done with the folder kept when the repo allows no push, so the rerun sees a clean rebase', async () => {
    const m = make({ author: 'someone' });
    const out = await m.ex.run(resolve(), ctx().c);
    expect(out).toMatchObject({ status: 'done', kept: true });
    expect(m.calls.some((c) => c[1] === 'push')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/status.run
  it('never rebases for a status update, so a conflict is no failure of it', async () => {
    const m = make({ rebase: 1 });
    await m.ex.run(work({ id: 'status:o/r#5', kind: 'update-status' }), ctx().c);
    expect(m.calls.some((c) => c[1] === 'rebase')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/settings.card.model
  it('picks the effort of a resolve run from the sweep, not from the assist that may be set low', () => {
    expect(agentKindOf(work({ kind: 'assist', resolve: ['a.ts'] }))).toBe('sweep');
    expect(agentKindOf(work({ kind: 'assist' }))).toBe('assist');
  });
});

describe('Old Catalyst pin on a stacked PR', () => {
  // @req FR:reactor/sweep-driver/prep.oldpin
  it('tells the AI session to skip the pr step, and skips the status update without a failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-pin-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.3.3' } }));
    const run = async (cmd: string, args: string[]) => {
      const a = args[0] === '-C' ? args.slice(2) : args;
      if (args.includes('--version')) return { code: 0, out: '1.0.0' };
      if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
      if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
      if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'xe/b', baseRefName: 'claude/stack', isCrossRepository: false, author: { login: 'me' } }) };
      if (a[0] === 'show') return { code: 0, out: JSON.stringify({ devDependencies: { '@xerilium/catalyst': '0.4.1' } }) };
      return { code: 0, out: '' };
    };
    const wt = { prepare: async () => ({ dir, cleanup: async () => undefined }) };
    const deps = createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' });
    const ai = fakeRunner('cli', { result: { ok: true } });
    const res = await exec([ai.r], { worktrees: wt, prepBranch: true, exec: run, deps }).run(work(), ctx().c);
    expect(res.status).toBe('done');
    expect(JSON.stringify(ai.specs[0])).toContain('needs 0.4 or later');
    const st = fakeRunner('cli', { result: { ok: true } });
    const skipped = await exec([st.r], { worktrees: wt, prepBranch: true, exec: run, deps }).run(work({ kind: 'update-status', id: 'status:o/r#5' }), ctx().c);
    expect(skipped).toMatchObject({ status: 'done', skipped: expect.stringContaining('Catalyst 0.3.3') });
  });
});

// @req FR:reactor/sweep-driver/monitor.volume.decimal
describe('the disk in decimal units', () => {
  it('reads a 1,948,455,240 KB volume with 165,229,176 KB free as 2.0 TB total and 1.8 TB used, as Finder does', async () => {
    const { volumeOf } = await import('../src/host/driver/worktree');
    const bsize = 4096;
    const v = volumeOf((1_948_455_240 * 1024) / bsize, bsize, (165_229_176 * 1024) / bsize)!;
    expect(v.totalMB).toBe(1_995_218);
    expect(v.usedMB).toBe(1_826_023);
    expect((v.totalMB / 1_000_000).toFixed(1)).toBe('2.0');
    expect((v.usedMB / 1_000_000).toFixed(1)).toBe('1.8');
  });
});

describe('a run on a PR the owner did not write', () => {
  const world = (author: string) => {
    const c = fakeRunner('cli', { result: { ok: true } });
    const run = async (cmd: string, args: string[]) => {
      if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: 'me\n' };
      if (cmd === 'gh' && args[0] === 'repo') return { code: 0, out: 'dev\n' };
      if (cmd === 'gh') return { code: 0, out: JSON.stringify({ headRefName: 'h', baseRefName: 'dev', isCrossRepository: false, author: { login: author } }) };
      return { code: 0, out: '' };
    };
    const ex = exec([c.r], { exec: run, runtime: () => ({ allow: ['Edit', 'Bash'], bypass: true }), lists: () => ({ allow: ['Bash', 'Bash(git:*)', 'Edit', 'Write'], deny: ['Bash(gh pr merge:*)'] }), deps: createDeps({ exists: () => true, version: () => '1.0.0', stamp: () => 's' }) });
    return { c, ex };
  };
  // @req FR:reactor/sweep-driver/switch.untrusted.tools @req FR:reactor/sweep-driver/run.bypass.owner
  it.each(['review', 'sweep', 'assist'] as const)('gives a %s run no bare Bash, Edit, or Write, and no bypass', async (kind) => {
    const x = world('someone');
    await x.ex.run(work({ kind, repoClass: 'other' }), ctx().c);
    const spec = x.c.specs[0]!;
    for (const t of ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash(git:*)']) expect(spec.allow).not.toContain(t);
    expect(spec.allow).toEqual(expect.arrayContaining(['Read', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh pr comment:*)', 'Bash(gh api:*)']));
    expect(spec.bypass).toBeUndefined();
    expect(spec.untrusted).toBe(true);
  });
});

describe('a report that speaks of permissions', () => {
  // @req FR:reactor/sweep-driver/run.refused.complaint
  it('does not fail a run that was refused no step', async () => {
    const c = fakeRunner('cli', { result: { ok: true, report: 'Fixed the handler. It now returns 403 when permission is denied.' } });
    expect((await exec([c.r]).run(work({ kind: 'sweep' }), ctx().c)).status).toBe('done');
  });
});

describe('the process group of a run', () => {
  // @req FR:reactor/sweep-driver/run.result.group
  it.skipIf(process.platform === 'win32')('ends with the run, so a process it left behind does not live on', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-group-'));
    const pidFile = join(dir, 'pid');
    const tool = join(dir, 'agent.sh');
    writeFileSync(tool, `#!/bin/sh\nsleep 30 >/dev/null 2>&1 &\necho $! > '${pidFile}'\ncat >/dev/null\necho '{"type":"result","is_error":false,"result":"ok"}'\n`);
    chmodSync(tool, 0o755);
    const h = await cliRunner({ command: tool }).launch({ prompt: 'x', cwd: dir, allow: [], deny: [], env: { PATH: process.env.PATH }, work: work() });
    expect((await h.done).ok).toBe(true);
    const left = Number(readFileSync(pidFile, 'utf8'));
    await vi.waitFor(() => expect(() => process.kill(left, 0)).toThrow());
  });
});
