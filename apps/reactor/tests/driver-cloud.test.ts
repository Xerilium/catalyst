import { reconcileCloud } from '../src/host/driver/executor-cloud-routes';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REACTOR_TRAILER } from '../src/host/trailer';
import { createDispatcher } from '../src/host/dispatch';
import { aiActionsOf, createDriver, type Clock } from '../src/host/driver/driver';
import type { Outcome, RunContext, SweepExecutor, Work } from '../src/host/driver/executor';
import {
  CHECK_MARKER, CLOUD_MIN_VERSION, CONTEXT_MARKER, NO_CATALYST, RUN_IN_COLLECTIONS, RUN_IN_PRS, RUN_IN_REPOS, statusOf, anyCloud, catalystFix, checkFirst, checkResult, classify, collectionOfRepo, isTrusted, NO_TERMINAL, plain, runInFor, startInPty, setRunIn, trustFix, cloudCheck, cloudMax, checkPrompt, cloudPrompt, cloudSessions, cloudTimeoutMin, createCloudExecutor, findResult, parseStart, reportOf, runInOf, runLine, type CloudExec,
} from '../src/host/driver/executor-cloud';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createPreflight, invalidLimits } from '../src/host/driver/preflight';
import { createRegistry } from '../src/host/driver/registry';
import { createCloudStore } from '../src/host/driver/executor-cloud-store';
import type { SpawnPty } from '../src/host/driver/executor-cloud-setup';
import { createCloudRoutes } from '../src/host/driver/executor-cloud-routes';
import type { Run } from '../src/host/driver/types';

const work = (over: Partial<Work> = {}): Work => ({ id: 'q1', key: 'o/r#7', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 7', at: '2026-12-17T10:00:00Z', ...over });
const START_OUT = 'Created cloud session: Review PR 7\nView: https://claude.ai/code/session_01ABC?from=cli&m=0\nResume with: claude --teleport session_01ABC\n';
const AUTH_OK = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' });
const comment = (runId: string) => `${CONTEXT_MARKER}\n⚛️ [Catalyst][Reactor] Reactor context\n## Decisions\n- none\n## Last report\nReviewed the PR. Two nits.\n## Suggested tasks\n- fix nits\n${runLine(runId)}`;

/** A scripted `gh` and `git`, and a fake pseudo terminal for `claude`. Each call is kept; no real command starts. */
function fakeExec(o: { pr?: { code: number; out: string }; clone?: number; cloneOut?: string; start?: { code: number; out: string }; polls?: string[]; list?: Record<string, string>; stray?: string; login?: string } = {}) {
  const calls: { cmd: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; timeoutMs?: number }[] = [];
  const polls = [...(o.polls ?? [])];
  const exec: CloudExec = async (cmd, args, opts) => {
    calls.push({ cmd, args, ...(opts.cwd ? { cwd: opts.cwd } : {}), env: opts.env, ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return o.pr ?? { code: 0, out: JSON.stringify({ headRefName: 'feat/x', isCrossRepository: false }) };
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') return { code: 0, out: o.list?.[args.includes('@me') ? 'mine' : 'all'] ?? '[]' };
    if (cmd === 'gh' && args[0] === 'repo') { if (!o.clone) mkdirSync(join(args[3]!, '.git'), { recursive: true }); return { code: o.clone ?? 0, out: o.cloneOut ?? '' }; }
    if (cmd === 'git') return { code: 0, out: '' };
    if (cmd === 'gh' && args[0] === 'api' && args[1] === 'user') return o.login === '' ? { code: 1, out: '' } : { code: 0, out: `${o.login ?? 'me'}\n` };
    if (cmd === 'gh' && args[0] === 'api' && args.some((a) => a.includes('created_at'))) return { code: 0, out: o.stray ?? '' };
    if (cmd === 'gh' && args[0] === 'api') return { code: 0, out: polls.shift() ?? '' };
    return { code: 1, out: 'unexpected' };
  };
  // The fake terminal prints the start output, then exits, as `claude --cloud` does.
  const pty: SpawnPty = (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts.cwd, env: opts.env });
    let data: (d: string) => void = () => undefined;
    let exit: () => void = () => undefined;
    setTimeout(() => { data((o.start ?? { out: START_OUT }).out); exit(); }, 0);
    return { onData: (fn) => { data = fn; }, onExit: (fn) => { exit = fn; }, write: () => undefined, resize: () => undefined, kill: () => undefined };
  };
  return { exec, calls, pty };
}

function cloudRig(o: Parameters<typeof fakeExec>[0] & { values?: Record<string, string>; trusted?: boolean | (() => boolean); hasBase?: () => boolean; noPty?: boolean; pass?: boolean; storeFile?: string; notReady?: () => string | undefined } = {}) {
  const fx = fakeExec(o);
  const root = mkdtempSync(join(tmpdir(), 'reactor-cloud-'));
  let t = 0;
  const values: Record<string, string> = { 'queue.agent.runIn': 'cloud', ...(o.values ?? {}) };
  const store = createCloudStore(o.storeFile ?? join(root, 'cloud.json'));
  if (o.pass !== false) store.setRepo('o/r', { state: 'pass', at: '2026-12-17T09:00:00Z' });
  const logs: [string, Record<string, unknown>][] = [];
  const ex = createCloudExecutor({
    exec: fx.exec, values: () => values, env: { PATH: '/bin', GH_TOKEN: 'secret' }, store, log: (e, f) => logs.push([e, f]), ...(o.notReady ? { notReady: o.notReady } : {}),
    base: (repo) => join(root, 'cloud', repo), trusted: typeof o.trusted === 'function' ? o.trusted : () => (o.trusted as boolean | undefined) ?? true, hasBase: o.hasBase ?? (() => true), ...(o.noPty ? {} : { pty: fx.pty }),
    sleep: async (ms) => { t += ms; }, now: () => t, id: () => 'abc',
  });
  const spawned: { backend: string; url?: string }[] = [];
  const ctx = (signal = new AbortController().signal): RunContext => ({ signal, runId: 'run9', spawned: (i) => { spawned.push(i); } });
  return { ex, ...fx, logs, spawned, ctx, values, store, root, base: join(root, 'cloud', 'o/r'), time: () => t };
}

describe('cloud settings', () => {
  // @req FR:reactor/sweep-driver/cloud.choose
  // @req FR:reactor/sweep-driver/cloud.capacity
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('reads where runs go, the cloud limit, and the wait, with defaults and ranges', () => {
    expect(runInOf({})).toBe('local');
    expect(runInOf({ 'queue.agent.runIn': 'Cloud' })).toBe('cloud');
    expect(runInOf({ 'queue.agent.runIn': 'mars' })).toBe('local');
    expect(cloudMax({})).toBe(5);
    expect(cloudMax({ 'queue.agent.cloudMax': '12' })).toBe(12);
    expect(cloudMax({ 'queue.agent.cloudMax': '21' })).toBe(5);
    expect(cloudTimeoutMin({})).toBe(60);
    expect(cloudTimeoutMin({ 'queue.agent.cloudTimeoutMin': '4' })).toBe(60);
    expect(invalidLimits({ 'queue.agent.cloudMax': '0', 'queue.agent.cloudTimeoutMin': '300' })).toEqual(['queue.agent.cloudMax', 'queue.agent.cloudTimeoutMin']);
  });
});

describe('cloud prompt and output', () => {
  // @req FR:reactor/sweep-driver/cloud.prompt
  // @req FR:reactor/sweep-driver/context.prompt
  // @req FR:reactor/sweep-driver/cloud.safe
  it('carries the command, the branch, and the line of the run, and no context of earlier runs', () => {
    const p = cloudPrompt(work({ context: { decisions: ['Keep the API'], threads: ['nit in a.ts'], lastReport: 'Fixed tests.', followups: ['docs'] } }), 'run9', 'feat/x');
    expect(p).toContain('/catalyst:pr-review 7');
    expect(p).not.toContain('You MUST NOT merge the PR');
    expect(p).not.toContain('Keep the API');
    expect(p).not.toContain('Fixed tests.');
    expect(p).toContain('feat/x');
    expect(p).toContain(CONTEXT_MARKER);
    expect(p).toContain('reactor-run:run9');
  });
  // @req FR:reactor/sweep-driver/cloud.start
  it('reads the session id and link from the output', () => {
    expect(parseStart(START_OUT)).toEqual({ id: 'session_01ABC', url: 'https://claude.ai/code/session_01ABC' });
    expect(parseStart('Error: Unable to create cloud session')).toEqual({});
  });
  // @req FR:reactor/sweep-driver/cloud.fail
  it('names each failure class with its fix', () => {
    expect(classify('Error: Failed to authenticate')).toMatch(/not signed in.*claude auth login/);
    expect(classify('Cloud sessions are disabled by your organization')).toMatch(/off for this account/);
    expect(classify('Branch feat/x is not on GitHub')).toMatch(/Push it/);
    expect(classify('Error: Unable to create cloud session')).toMatch(/Check your GitHub connection and cloud environment/);
    expect(classify('something odd')).toBeUndefined();
    // A loose match on a word no longer guesses a cause.
    expect(classify('Cloning github.com/o/r finished, no environment variables set')).toBeUndefined();
    expect(classify('Error: no environments found')).toMatch(/Check your GitHub connection and cloud environment/);
  });
  // @req FR:reactor/sweep-driver/cloud.track.reconcile
  it('reads each waiting run by itself and settles it: done with a late result, gave up with the cause the PR shows', async () => {
    const ends: [string, string, string?][] = [];
    const registry = { finish: (id: string, st: string, x?: { error?: string }) => { ends.push([id, st, x?.error]); return undefined; }, update: () => undefined };
    const cloud = { state: () => ({ repos: {}, sessions: [{ run: 'a', waiting: true }, { run: 'b', waiting: true }, { run: 'c', waiting: true }, { run: 'd', waiting: false }] }), recheck: async (id: string) => (id === 'a' ? { found: true, report: 'ok' } : id === 'b' ? { found: true, error: 'It holds a file name.' } : { found: false }) };
    let changed = 0;
    expect(await reconcileCloud(cloud as never, registry as never, () => { changed++; })).toBe(2);
    expect(ends).toEqual([['a', 'done', undefined], ['b', 'gaveup', 'It holds a file name.']]);
    expect(changed).toBe(1);
  });
  // @req FR:reactor/sweep-driver/cloud.track.scan
  it('scans the recent PRs of its cloud runs and names the ones that hold a file-name comment', async () => {
    const hit = cloudRig({ stray: JSON.stringify('@/tmp/reactor-comment-final.md') });
    expect(await hit.ex.scanStray([{ key: 'o/r#28', since: '2026-12-18T00:00:00Z' }])).toEqual(['o/r#28']);
    const none = cloudRig({ stray: JSON.stringify('A real comment') });
    expect(await none.ex.scanStray([{ key: 'o/r#28', since: '2026-12-18T00:00:00Z' }])).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/cloud.track.stray
  it('says the session finished with a comment that holds a file name, not that it timed out, and a check says the same', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' }, stray: [JSON.stringify('Looks good.'), JSON.stringify('@/tmp/reactor-comment-final.md\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_')].join('\n') });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'failed', error: 'The cloud session finished, but its comment holds a file name and not its result. Open the session: https://claude.ai/code/session_01ABC', noRetry: true, offerLocal: true });
    expect(await r.ex.recheck('run9')).toMatchObject({ found: true, error: expect.stringContaining('holds a file name') });
    // The prompt tells the session how to post a file.
    expect(cloudPrompt(work(), 'run9', 'feat/x')).toContain('gh api -F body=@file');
    // A cloud run names Reactor as the driver, in the prompt, because its env is not ours. @req FR:reactor/sweep-driver/context.comment.driver
    expect(cloudPrompt(work(), 'run9', 'feat/x')).toContain('CATALYST_DRIVER=reactor');
    expect(cloudPrompt(work(), 'run9', 'feat/x')).toContain(`CATALYST_DRIVER_TRAILER=${REACTOR_TRAILER}`);
    expect(checkPrompt('o/r', '7', 'line')).toContain('gh api -F body=@file');
    // A comment that only looks like a file name in the middle of a text is no stray.
    const ok = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' }, stray: JSON.stringify('See @someone for the file @/tmp/x.md') });
    expect(await ok.ex.run(work(), ok.ctx())).toMatchObject({ error: expect.stringContaining('No result in 5 min') });
  });
  // @req FR:reactor/sweep-driver/cloud.track
  it('finds the context comment of the run and its report', () => {
    expect(findResult([comment('run8')], 'run9')).toBeUndefined();
    expect(findResult(['reactor-run:run9'], 'run9')).toBeUndefined();
    const body = findResult([comment('run9')], 'run9')!;
    expect(reportOf(body, 'run9')).toBe('Reviewed the PR. Two nits.');
    expect(reportOf(`${CONTEXT_MARKER}\nDone.\n${runLine('run9')}`, 'run9')).toBe('Done.');
  });
  // @req FR:reactor/sweep-driver/cloud.prompt.status
  it('tells the session to keep a status line of the run, and reads it', () => {
    const p = cloudPrompt(work(), 'run9', 'feat/x');
    expect(p).toContain('reactor-run:run9 working');
    expect(p).toContain('reactor-run:run9 done');
    expect(p).toContain('reactor-run:run9 blocked: {the reason in one sentence}');
    expect(statusOf('x\nreactor-run:run9 working', 'run9')).toEqual({ status: 'working' });
    expect(statusOf('x\nreactor-run:run9 done', 'run9')).toEqual({ status: 'done' });
    expect(statusOf('x\nreactor-run:run9', 'run9')).toEqual({ status: 'done' });
    expect(statusOf('x\nreactor-run:run9 blocked: The tests need a secret.', 'run9')).toEqual({ status: 'blocked', reason: 'The tests need a secret.' });
    expect(statusOf('x\nreactor-run:run9 Blocked', 'run9')).toEqual({ status: 'blocked', reason: 'The session did not say why.' });
    expect(statusOf('reactor-run:run90 done', 'run9')).toBeUndefined();
    expect(reportOf(`${CONTEXT_MARKER}\nDone.\n${runLine('run9')} done`, 'run9')).toBe('Done.');
  });
});

describe('cloud check', () => {
  const gh = (code: number) => async () => ({ code, out: '' });
  // @req FR:reactor/sweep-driver/cloud.ready
  it('passes only with a new Claude Code, a Claude account, and the GitHub CLI signed in', async () => {
    expect((await cloudCheck(gh(0), undefined, AUTH_OK)).reason).toMatch(/Install Claude Code/);
    expect((await cloudCheck(gh(0), '2.1.100 (Claude Code)', AUTH_OK)).reason).toContain(CLOUD_MIN_VERSION);
    expect((await cloudCheck(gh(0), '2.1.215 (Claude Code)', JSON.stringify({ loggedIn: true, authMethod: 'api_key' }))).reason).toMatch(/Claude account/);
    expect((await cloudCheck(gh(1), '2.1.215 (Claude Code)', AUTH_OK)).reason).toMatch(/gh auth login/);
    expect(await cloudCheck(gh(0), '2.2.0 (Claude Code)', AUTH_OK)).toEqual({ id: 'cloud', ok: true, reason: '' });
  });
  // @req FR:reactor/sweep-driver/cloud.ready
  it('adds the cloud check to the preflight only while runs go to the cloud', async () => {
    const proc = async (cmd: string, args: string[]) => (cmd === 'gh' ? { code: 1, out: '' } : args[0] === 'auth' ? { code: 0, out: AUTH_OK } : { code: 0, out: '2.1.215 (Claude Code)' });
    const local = await createPreflight({ proc, values: () => ({}) })();
    expect(local.checks.map((c) => c.id)).not.toContain('cloud');
    const cloud = await createPreflight({ proc, values: () => ({ 'queue.agent.runIn': 'cloud' }) })();
    expect(cloud.checks.find((c) => c.id === 'cloud')).toMatchObject({ ok: false, optional: true, reason: 'Sign in to GitHub to run in the cloud. Run `gh auth login`.' });
    // A failed cloud check holds no run on this Mac and no AI action.
    expect(cloud.ok).toBe(true);
    expect(aiActionsOf(cloud)).toEqual({ ready: true });
  });
});

describe('cloud executor', () => {
  // @req FR:reactor/sweep-driver/cloud.choose
  it('runs a request in the cloud only when the setting or the request says so', () => {
    const r = cloudRig({ values: { 'queue.agent.runIn': 'local' } });
    expect(r.ex.canRun(work())).toBe(false);
    expect(r.ex.canRun(work({ runIn: 'cloud' }))).toBe(true);
    r.values['queue.agent.runIn'] = 'cloud';
    expect(r.ex.canRun(work())).toBe(true);
    expect(r.ex.canRun(work({ runIn: 'local' }))).toBe(false);
    expect(r.ex.place).toBe('cloud');
  });
  // @req FR:reactor/sweep-driver/cloud.base
  // @req FR:reactor/sweep-driver/cloud.start
  // @req FR:reactor/sweep-driver/cloud.track
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.track.nolink
  // @req FR:reactor/sweep-driver/cloud.safe
  it('starts from the base clone at the PR branch under a pseudo terminal, reports the link, and ends with the report', async () => {
    const r = cloudRig({ polls: ['', comment('run8'), comment('run9')] });
    const out = await r.ex.run(work(), r.ctx());
    expect(out).toEqual({ status: 'done', report: 'Reviewed the PR. Two nits.' });
    expect(r.calls.find((c) => c.args[0] === 'repo')!.args).toEqual(['repo', 'clone', 'o/r', r.base, '--', '--depth', '1']);
    expect(r.calls.filter((c) => c.cmd === 'git').map((c) => c.args)).toEqual([
      ['-C', r.base, 'fetch', '--depth', '1', 'origin', '+refs/heads/feat/x:refs/remotes/origin/feat/x'],
      ['-C', r.base, 'checkout', '--force', '-B', 'feat/x', 'origin/feat/x'],
    ]);
    const start = r.calls.find((c) => c.cmd === 'claude')!;
    expect(start.args[0]).toBe('--cloud');
    expect(start.args[1]).toContain('reactor-run:run9');
    expect(start.cwd).toBe(r.base);
    expect(start.env.GH_TOKEN).toBeUndefined();
    // @req FR:reactor/sweep-driver/registry.record.command @req FR:reactor/sweep-driver/registry.record.with
    expect(r.spawned).toEqual([{ backend: 'cloud', url: 'https://claude.ai/code/session_01ABC', command: '/catalyst:pr-review 7', ranWith: 'claude --cloud' }]);
    // Each read of the PR is read-only, after 30 s, then 60 s, then 120 s.
    // Only a comment of the signed-in user counts, so no one else can forge the result or the report of a run. @req NFR:reactor/sweep-driver/safe
    const reads = r.calls.filter((c) => c.args[0] === 'api' && c.args[1] !== 'user');
    expect(reads.every((c) => c.args.some((a) => a.includes('.user.login == "me"')))).toBe(true);
    expect(r.calls.filter((c) => c.args[0] === 'api').every((c) => !c.args.includes('-X') && !c.args.includes('--method'))).toBe(true);
    expect(r.calls.filter((c) => c.args[0] === 'api' && c.args[1] !== 'user')).toHaveLength(3);
    expect(r.time()).toBe(210_000);
    // No session is kept after a result; a run that ends well proves the repo.
    expect(r.store.get().sessions).toEqual([]);
    expect(r.store.repo('o/r')!.url).toBe('https://claude.ai/code/session_01ABC');
  });
  // @req FR:reactor/sweep-driver/cloud.start
  it('reads the link from terminal output with color codes', () => {
    expect(parseStart(`\x1b[1mCreated cloud session: x\x1b[0m\r\nView: \x1b[4mhttps://claude.ai/code/session_9?from=cli\x1b[0m\r\n`).url).toBe('https://claude.ai/code/session_9');
    expect(plain('a\x1b[31mb\r\n')).toBe('ab\n');
  });
  // @req FR:reactor/sweep-driver/cloud.start.pty
  it('starts claude itself in the pseudo terminal, with no wrapper command such as script', async () => {
    const r = cloudRig({ polls: [comment('run9')] });
    await r.ex.run(work(), r.ctx());
    expect(r.calls.filter((c) => c.cmd !== 'gh' && c.cmd !== 'git').map((c) => c.cmd)).toEqual(['claude']);
    // No wrapper is left in the source, on any OS.
    const src = readFileSync(join(__dirname, '../src/host/driver/executor-cloud.ts'), 'utf8');
    expect(src).not.toMatch(/['"]script['"]|\/dev\/null/);
  });
  // @req FR:reactor/sweep-driver/cloud.start.pty
  // @req FR:reactor/sweep-driver/cloud.start.output
  // @req FR:reactor/sweep-driver/cloud.fail
  it('names a start whose input is a socket and not a terminal, logs the real output, and offers this Mac', async () => {
    // What a wrapper prints when the host gives it a socket for input.
    const raw = 'script: tcgetattr/ioctl: Operation not supported on socket\r\n';
    const r = cloudRig({ start: { code: 1, out: raw } });
    const out = await r.ex.run(work(), r.ctx());
    expect(out).toEqual({ status: 'failed', error: NO_TERMINAL, noRetry: true, offerLocal: true, blocker: { type: 'needs-local', steps: [] } });
    expect(out.error).not.toContain('tcgetattr');
    expect(r.logs.find(([e]) => e === 'cloud.start-output')).toEqual(['cloud.start-output', { repo: 'o/r', branch: 'feat/x', out: 'script: tcgetattr/ioctl: Operation not supported on socket' }]);
    expect(classify('stdin: Inappropriate ioctl for device')).toBe(NO_TERMINAL);
    expect(classify('Raw mode is not supported on the current process.stdin')).toBe(NO_TERMINAL);
  });
  // @req FR:reactor/sweep-driver/cloud.start.pty
  it('refuses a start with no pseudo terminal, with the reason and no retry', async () => {
    const r = cloudRig({ noPty: true });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'failed', error: NO_TERMINAL, noRetry: true, offerLocal: true, blocker: { type: 'needs-local', steps: [] } });
    expect(r.calls.some((c) => c.cmd === 'claude')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.start
  it('stops the local command once the link shows, and at the end of the wait', async () => {
    const killed: string[] = [];
    const fake = (lines: string[], name: string): SpawnPty => () => {
      let data: (d: string) => void = () => undefined;
      setTimeout(() => { for (const l of lines) data(l); }, 0);
      return { onData: (fn) => { data = fn; }, onExit: () => undefined, write: () => undefined, resize: () => undefined, kill: () => { killed.push(name); } };
    };
    expect(await startInPty(fake(['Created\r\n', 'View: https://claude.ai/code/s1\r\n'], 'link'), 'p', { cwd: '/b', env: {}, timeoutMs: 60_000 })).toMatchObject({ timedOut: false });
    expect(await startInPty(fake(['Quick safety check: do you trust this folder?'], 'trust'), 'p', { cwd: '/b', env: {}, timeoutMs: 60_000 })).toMatchObject({ timedOut: false });
    expect(await startInPty(fake(['Starting'], 'slow'), 'p', { cwd: '/b', env: {}, timeoutMs: 20 })).toEqual({ out: 'Starting', timedOut: true });
    expect(killed).toEqual(['link', 'trust', 'slow']);
    // A terminal that cannot spawn answers its error as output.
    expect(await startInPty(() => { throw new Error('posix_spawnp failed.'); }, 'p', { cwd: '/b', env: {}, timeoutMs: 60_000 })).toEqual({ out: 'posix_spawnp failed.', timedOut: false });
  });
  // @req FR:reactor/sweep-driver/cloud.base.trust
  // @req FR:reactor/sweep-driver/cloud.fail
  it('refuses to start from a base clone Claude Code does not trust, and names the one step', async () => {
    const r = cloudRig({ trusted: false });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'failed', error: trustFix('o / r'), noRetry: true, setup: { repo: 'o/r', missing: ['Trust the folder'] } });
    expect(r.calls.some((c) => c.cmd === 'claude')).toBe(false);
    // The trust dialog in the output says the same.
    expect(classify('Quick safety check: Is this a project you created or one you trust?', '/b')).toBe(trustFix('/b'));
  });
  // @req FR:reactor/sweep-driver/cloud.base.trust
  it('reads the trust of a folder from the Claude Code file, and never writes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-trust-'));
    const file = join(dir, 'claude.json');
    writeFileSync(file, JSON.stringify({ projects: { [dir]: { hasTrustDialogAccepted: true }, '/x': { hasTrustDialogAccepted: false } } }));
    expect(isTrusted(dir, file)).toBe(true);
    expect(isTrusted('/x', file)).toBe(false);
    expect(isTrusted(dir, join(dir, 'none.json'))).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.start.fork
  it('refuses a PR from a fork', async () => {
    const r = cloudRig({ pr: { code: 0, out: JSON.stringify({ headRefName: 'main', isCrossRepository: true }) } });
    expect(await r.ex.run(work(), r.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/fork/), noRetry: true });
    expect(r.calls.some((c) => c.cmd === 'claude')).toBe(false);
  });
  // @req FR:reactor/sweep-driver/cloud.fail
  // @req FR:reactor/sweep-driver/cloud.start.once
  it('names a failed start, and never retries a start that may have made a session', async () => {
    const r = cloudRig({ start: { code: 1, out: 'Error: Unable to create cloud session' } });
    expect(await r.ex.run(work(), r.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/cloud environment/), noRetry: true });
    const u = cloudRig({ start: { code: 1, out: 'odd' } });
    expect(await u.ex.run(work(), u.ctx())).toMatchObject({ status: 'failed', error: 'The cloud session did not start. See the run log for the output of Claude Code.', noRetry: true, offerLocal: true });
    const c = cloudRig({ clone: 128 });
    expect(await c.ex.run(work(), c.ctx())).toMatchObject({ status: 'failed', error: 'Reactor could not clone o / r.' });
    // The cause shows only when the output of the command shows it. @req FR:reactor/sweep-driver/cause
    const n = cloudRig({ clone: 128, cloneOut: 'fatal: Repository not found.' });
    expect(await n.ex.run(work(), n.ctx())).toMatchObject({ status: 'failed', error: 'Reactor could not clone o / r. GitHub did not find the repo.' });
  });
  // @req FR:reactor/sweep-driver/cloud.hold.start
  it('starts nothing for a repo with no cloud pass, and names the setup it needs', async () => {
    const r = cloudRig({ pass: false });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'failed', error: checkFirst('o / r'), noRetry: true, setup: { repo: 'o/r', missing: ['Check cloud'] } });
    expect(checkFirst('o / r')).toBe('Set up cloud for o / r in Settings first.');
    expect(r.calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/cloud.start.once
  it('tracks a kept session again after a restart, and starts no second one', async () => {
    const root = mkdtempSync(join(tmpdir(), 'reactor-once-'));
    const file = join(root, 'cloud.json');
    const store = createCloudStore(file);
    store.put({ request: 'q1', line: 'run1', run: 'run1', key: 'o/r#7', url: 'https://claude.ai/code/s0', at: '2026-12-17T09:00:00Z' });
    const r = cloudRig({ storeFile: file, polls: [comment('run1')] });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'done', report: 'Reviewed the PR. Two nits.' });
    expect(r.calls.some((c) => c.cmd === 'claude' || c.args[0] === 'pr')).toBe(false);
    expect(r.spawned).toMatchObject([{ backend: 'cloud', url: 'https://claude.ai/code/s0', ranWith: 'claude --cloud' }]);
  });
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  // @req FR:reactor/sweep-driver/cloud.track.repoll
  // @req FR:reactor/sweep-driver/cloud.local
  it('ends with no result after the wait, keeps the run waiting, offers this Mac, and a check finds the late result', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' } });
    const out = await r.ex.run(work(), r.ctx());
    expect(out).toEqual({ status: 'failed', error: 'No result in 5 min. Open the session: https://claude.ai/code/session_01ABC', noRetry: true, offerLocal: true });
    expect(r.time()).toBe(5 * 60_000);
    expect(r.ex.timeoutMs!()).toBe(10 * 60_000);
    expect(r.ex.state().sessions).toMatchObject([{ request: 'q1', run: 'run9', waiting: true }]);
    expect(await r.ex.recheck('run9')).toEqual({ found: false });
    expect(await r.ex.recheck('nope')).toMatchObject({ found: false, error: expect.any(String) });
    const late = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' }, storeFile: join(r.root, 'cloud.json'), polls: [comment('run9')] });
    expect(await late.ex.recheck('run9')).toEqual({ found: true, report: 'Reviewed the PR. Two nits.' });
    expect(late.ex.state().sessions).toEqual([]);
    // No session starts on a check.
    expect(late.calls.some((c) => c.cmd === 'claude')).toBe(false);
  });
  // @req NFR:reactor/sweep-driver/safe
  it('reads no comment when the sign-in is unknown, so a forged result never counts', async () => {
    const done = comment('run9').replace(runLine('run9'), `${runLine('run9')} done`);
    const r = cloudRig({ polls: [done, done, done, done, done, done, done, done], login: '', values: { 'queue.agent.cloudTimeoutMin': '5' } });
    const out = await r.ex.run(work(), r.ctx());
    expect(out.status).not.toBe('done');
    expect(r.calls.filter((c) => c.args[0] === 'api' && c.args[1] !== 'user' && c.args.includes('--paginate') && !c.args.some((a) => a.includes('created_at')))).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/cloud.track
  // @req FR:reactor/sweep-driver/cloud.track.blocked
  it('keeps tracking while the session works, and ends a blocked run with its reason, no retry, and an offer of this Mac', async () => {
    const working = comment('run9').replace(runLine('run9'), `${runLine('run9')} working`);
    const done = comment('run9').replace(runLine('run9'), `${runLine('run9')} done`);
    const r = cloudRig({ polls: [working, done] });
    expect(await r.ex.run(work(), r.ctx())).toEqual({ status: 'done', report: 'Reviewed the PR. Two nits.' });
    expect(r.calls.filter((c) => c.cmd === 'gh' && c.args[0] === 'api' && c.args[1] !== 'user')).toHaveLength(2);
    const blocked = comment('run9').replace(runLine('run9'), `${runLine('run9')} blocked: The tests need a secret.`);
    const b = cloudRig({ polls: [blocked] });
    expect(await b.ex.run(work(), b.ctx())).toMatchObject({ status: 'failed', error: 'The cloud session is blocked: The tests need a secret.', noRetry: true, offerLocal: true, blocker: { type: 'unknown', steps: [] } });
    expect(b.ex.state().sessions).toEqual([]);
    const waits = comment('run9').replace(runLine('run9'), `${runLine('run9')} blocked: Wait for the CI checks.`);
    const w = cloudRig({ polls: [waits] });
    expect(await w.ex.run(work(), w.ctx())).toMatchObject({ status: 'done', waits: ['Wait for the CI checks'] });
  });
  // @req FR:reactor/sweep-driver/cloud.stop
  it('ends only the tracking on a stop and names the link', async () => {
    const r = cloudRig();
    const ac = new AbortController();
    const ctx = r.ctx(ac.signal);
    const spawned = ctx.spawned;
    ctx.spawned = (i) => { spawned(i); ac.abort(); };
    expect(await r.ex.run(work(), ctx)).toEqual({ status: 'cancelled', error: 'Reactor stopped tracking this session. To stop it, open https://claude.ai/code/session_01ABC.' });
  });
  // @req FR:reactor/sweep-driver/cloud.capacity
  it('holds a new run while the cloud limit is full', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudMax': '1' }, polls: [comment('run9')] });
    expect(r.ex.admit!()).toBeUndefined();
    const going = r.ex.run(work(), r.ctx());
    expect(r.ex.admit!()).toMatch(/limit is 1/);
    await going;
    expect(r.ex.admit!()).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.stop
  it('shows each active cloud run as a session of Reactor with its link, not stoppable', () => {
    const run = (id: string, status: Run['status'], backend = 'cloud'): Run => ({ id, key: 'o/r#7', kind: 'review', backend, startedAt: '2026-12-17T10:00:00Z', status, servers: 0, attempt: 1, url: 'https://claude.ai/code/s1' });
    expect(cloudSessions([run('a', 'running'), run('b', 'done'), run('c', 'running', 'cli')])).toEqual([
      { id: 'a', name: 'o/r#7', kind: 'cloud', kindLabel: 'Cloud', folder: '', startedAt: '2026-12-17T10:00:00Z', cpu: 0, memMB: 0, status: 'active', owner: 'reactor', pid: 0, stoppable: false, url: 'https://claude.ai/code/s1' },
    ]);
  });
});

/** A clock that only moves when the test says so. */
const stillClock: Clock = { now: () => 0, every: () => () => undefined, after: () => () => undefined };
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

/** An executor whose runs end when the test says so. */
function held(name: string, place: 'local' | 'cloud', can: (w: Work) => boolean, admit?: () => string | undefined) {
  const started: { work: Work; ctx: RunContext; finish: (o: Outcome) => void }[] = [];
  const ex: SweepExecutor = {
    name, place, canRun: can, ...(admit ? { admit } : {}),
    run: (w, ctx) => new Promise<Outcome>((ok) => { started.push({ work: w, ctx, finish: ok }); ctx.spawned(place === 'cloud' ? { backend: name, url: 'https://claude.ai/code/s1' } : { backend: 'cli', pid: 100 + started.length }); }),
  };
  return { ex, started };
}

describe('driver with a cloud executor', () => {
  function rig(admit?: () => string | undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-cdrv-'));
    let n = 0;
    const values = { 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '1' };
    const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n++)), id: () => `q${n}` });
    const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
    const cloud = held('cloud', 'cloud', (w) => w.key.startsWith('c/'), admit);
    const local = held('ui', 'local', () => true);
    const driver = createDriver({
      executors: [cloud.ex, local.ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry,
      governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() },
      values: () => values, clock: stillClock, file: join(dir, 'driver.json'),
    });
    const queue = (key: string) => dispatcher.dispatch({ key, kind: 'review', repoClass: 'catalyst', command: '/c review' });
    return { driver, registry, dispatcher, cloud, local, queue };
  }
  // @req FR:reactor/sweep-driver/cloud.capacity
  // @req FR:reactor/sweep-driver/cloud.track.link
  // @req FR:reactor/sweep-driver/cloud.prompt
  it('counts a cloud run against the one max of sessions with the local runs, and keeps its link and run id', async () => {
    const r = rig();
    r.queue('c/r#1');
    r.queue('c/r#2');
    r.queue('l/r#3');
    await r.driver.tick();
    // The max is 1: the cloud run takes it, so the next cloud run and the local run wait.
    expect(r.cloud.started).toHaveLength(1);
    expect(r.local.started).toHaveLength(0);
    expect(r.driver.view().capacity.meters.find((m) => m.kind === 'sessions')!.used).toBe(1);
    expect(r.driver.view().flyout!.sessions).toMatchObject({ reactor: 1, items: [{ key: 'c/r#1', cloud: true }] });
    const run = r.registry.list().find((x) => x.key === 'c/r#1')!;
    expect(run.url).toBe('https://claude.ai/code/s1');
    expect(r.cloud.started[0]!.ctx.runId).toBe(run.id);
  });
  // @req FR:reactor/sweep-driver/cloud.capacity
  it('holds cloud runs at the cloud limit and still starts a run on this Mac', async () => {
    const r = rig(() => 'full');
    r.queue('c/r#1');
    r.queue('l/r#2');
    await r.driver.tick();
    expect(r.cloud.started).toHaveLength(0);
    expect(r.local.started).toHaveLength(1);
    expect(r.dispatcher.list().find((q) => q.key === 'c/r#1')!.status).toBe('queued');
  });
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('gives up at once on a run that must not retry', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    r.cloud.started[0]!.finish({ status: 'failed', error: 'No result in 60 min.', noRetry: true });
    await flush();
    expect(r.registry.list()[0]!.status).toBe('gaveup');
    expect(r.dispatcher.list()[0]!.status).toBe('failed');
  });
});

describe('where each repo runs', () => {
  const values = { 'queue.agent.runIn': 'local', 'queue.collections': 'Work=o|x/one', [RUN_IN_COLLECTIONS]: 'Work=cloud;other=local', [RUN_IN_REPOS]: 'o/keep=local;z/r=cloud' };
  // @req FR:reactor/sweep-driver/cloud.choose
  it('takes the repo, then its collection, then the default', () => {
    expect(collectionOfRepo(values, 'o/r')).toBe('Work');
    expect(collectionOfRepo(values, 'x/one')).toBe('Work');
    expect(collectionOfRepo(values, 'q/r')).toBe('q');
    expect(runInFor(values, 'o/r')).toBe('cloud');
    expect(runInFor(values, 'O/Keep')).toBe('local');
    expect(runInFor(values, 'z/r')).toBe('cloud');
    expect(runInFor(values, 'q/r')).toBe('local');
    expect(runInFor({ ...values, 'queue.agent.runIn': 'cloud' }, 'q/r')).toBe('cloud');
  });
  // @req FR:reactor/sweep-driver/cloud.choose
  it('sets and clears the place of one name', () => {
    expect(setRunIn('a=cloud;b=local', 'A', 'local')).toBe('b=local;A=local');
    expect(setRunIn('a=cloud;b=local', 'b', undefined)).toBe('a=cloud');
    expect(setRunIn(undefined, 'o/r', 'cloud')).toBe('o/r=cloud');
  });
  // @req FR:reactor/sweep-driver/cloud.choose
  // @req FR:reactor/sweep-driver/cloud.choose.seam
  it('picks the cloud executor for a repo that runs in the cloud', () => {
    const r = cloudRig({ values });
    expect(r.ex.canRun(work({ key: 'o/r#1' }))).toBe(true);
    expect(r.ex.canRun(work({ key: 'o/keep#1' }))).toBe(false);
    expect(r.ex.canRun(work({ key: 'o/keep#1', runIn: 'cloud' }))).toBe(true);
  });
  // @req FR:reactor/sweep-driver/cloud.hold
  it('keeps a run of a repo set to the cloud there, and names each setup step it lacks', () => {
    let ok = true;
    let base = false;
    let trust = false;
    const r = cloudRig({ pass: false, notReady: () => (ok ? undefined : 'Update Claude Code.'), hasBase: () => base, trusted: () => trust });
    // The setting decides; a repo that needs setup never runs on this Mac in its place.
    expect(r.ex.canRun(work({ key: 'o/r#1' }))).toBe(true);
    expect(r.ex.setup!(work({ key: 'o/r#1' }))).toEqual({ repo: 'o/r', missing: ['Copy the repo', 'Trust the folder', 'Check cloud'] });
    base = true; trust = true;
    expect(r.ex.missing('o/r')).toEqual(['Check cloud']);
    r.store.setRepo('o/r', { state: 'checking', at: '2026-12-17T09:00:00Z' });
    expect(r.ex.missing('o/r')).toEqual(['Check cloud (running now)']);
    r.store.setRepo('o/r', { state: 'pass', at: '2026-12-17T09:00:00Z' });
    expect(r.ex.setup!(work({ key: 'o/r#1' }))).toBeUndefined();
    ok = false;
    expect(r.ex.setup!(work({ key: 'o/r#1' }))).toEqual({ repo: 'o/r', missing: ['Update Claude Code'] });
    // A session an earlier run started is tracked again with no setup.
    r.store.put({ request: 'q1', line: 'run1', run: 'run1', key: 'o/r#1', url: 'https://claude.ai/code/s0', at: '2026-12-17T09:00:00Z' });
    expect(r.ex.setup!(work({ id: 'q1', key: 'o/r#1' }))).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/cloud.choose
  it('takes the place of one PR over its repo', () => {
    const v = { [RUN_IN_REPOS]: 'o/r=cloud', [RUN_IN_PRS]: 'o/r#2=local' };
    expect(runInFor(v, 'o/r', 'o/r#1')).toBe('cloud');
    expect(runInFor(v, 'o/r', 'O/R#2')).toBe('local');
    expect(anyCloud({ [RUN_IN_PRS]: 'o/r#2=cloud' })).toBe(true);
  });
  // @req FR:reactor/sweep-driver/cloud.ready
  it('checks the cloud while any setting sends runs there', async () => {
    expect(anyCloud({})).toBe(false);
    expect(anyCloud({ [RUN_IN_REPOS]: 'o/r=local' })).toBe(false);
    expect(anyCloud({ [RUN_IN_REPOS]: 'o/r=cloud' })).toBe(true);
    expect(anyCloud({ [RUN_IN_COLLECTIONS]: 'Work=cloud' })).toBe(true);
    const proc = async (cmd: string, args: string[]) => (cmd === 'gh' ? { code: 0, out: '' } : args[0] === 'auth' ? { code: 0, out: AUTH_OK } : { code: 0, out: '2.1.215 (Claude Code)' });
    const p = await createPreflight({ proc, values: () => ({ [RUN_IN_REPOS]: 'o/r=cloud' }) })();
    expect(p.checks.find((c) => c.id === 'cloud')).toEqual({ id: 'cloud', ok: true, reason: '', optional: true });
  });
});

describe('Catalyst in the cloud', () => {
  // @req FR:reactor/sweep-driver/cloud.catalyst
  it('loads Catalyst first for a Catalyst command, and not for other work', () => {
    const p = cloudPrompt(work(), 'run9', 'feat/x');
    expect(p.indexOf('npx -y -p @xerilium/catalyst catalyst-bootstrap')).toBeLessThan(p.indexOf('/catalyst:pr-review 7'));
    expect(p).toContain('npm install --no-save --no-package-lock @xerilium/catalyst');
    expect(p).toContain('node_modules/@xerilium/catalyst/skills/{skill}/SKILL.md');
    expect(p).toContain(NO_CATALYST);
    expect(p).toContain('gh api');
    expect(cloudPrompt(work({ repoClass: 'other', command: undefined, kind: 'assist' }), 'run9', 'feat/x')).not.toContain('catalyst-bootstrap');
  });
  // @req FR:reactor/sweep-driver/cloud.catalyst.fail
  it('ends a run that could not load Catalyst as failed, with the fix and no retry', async () => {
    expect(catalystFix('o/r', 'All good.')).toBeUndefined();
    expect(catalystFix('o/r', 'Catalyst did not load: npm 403.')).toBe('Catalyst did not load in the cloud: npm 403. Let the cloud environment reach registry.npmjs.org, or run it on this computer.');
    const body = `${CONTEXT_MARKER}\n## Last report\nCatalyst did not load: npm 403\n## Suggested tasks\n- none\n${runLine('run9')}`;
    const r = cloudRig({ polls: [body] });
    expect(await r.ex.run(work(), r.ctx())).toMatchObject({ status: 'failed', error: expect.stringMatching(/^Catalyst did not load in the cloud: npm 403\./), noRetry: true });
  });
});

describe('cloud check of a repo', () => {
  const check = (line: string, result: string) => `${CHECK_MARKER}\n⚛️ [Catalyst][Reactor] Reactor cloud check\nResult: ${result}\n${line}`;
  const settle = async (r: ReturnType<typeof cloudRig>) => { for (let i = 0; i < 20 && r.store.repo('o/r')?.state === 'checking'; i++) await flush(); };
  // @req FR:reactor/sweep-driver/cloud.validate
  // @req FR:reactor/sweep-driver/cloud.validate.keep
  it('starts one check on request on a PR of the owner, and keeps the pass', async () => {
    const r = cloudRig({ pass: false, list: { mine: JSON.stringify([{ number: 4, headRefName: 'feat/y', isCrossRepository: false }]) }, polls: [check('reactor-run:check-abc', 'pass')] });
    expect(await r.ex.validate('o/r')).toMatchObject({ state: 'checking' });
    await settle(r);
    expect(r.store.repo('o/r')).toMatchObject({ state: 'pass', url: 'https://claude.ai/code/session_01ABC' });
    const start = r.calls.find((c) => c.cmd === 'claude')!;
    expect(start.args[1]).toContain('Do not edit files, commit, or push.');
    expect(start.args[1]).toContain('PR 4 of o/r');
    expect(start.args[1]).toContain(CHECK_MARKER);
    expect(r.calls.filter((c) => c.cmd === 'git')[1]!.args).toContain('feat/y');
    expect(r.calls.filter((c) => c.cmd === 'claude')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/cloud.validate
  it('keeps the reason of a failed check, and of a folder not trusted yet', async () => {
    const list = { all: JSON.stringify([{ number: 9, headRefName: 'main', isCrossRepository: true }, { number: 5, headRefName: 'feat/z', isCrossRepository: false }]) };
    const r = cloudRig({ pass: false, list, polls: [check('reactor-run:check-abc', 'fail: npm 403')] });
    await r.ex.validate('o/r');
    await settle(r);
    expect(r.store.repo('o/r')).toMatchObject({ state: 'fail', reason: 'npm 403' });
    const t = cloudRig({ pass: false, list, trusted: false });
    await t.ex.validate('o/r');
    await settle(t);
    expect(t.store.repo('o/r')).toMatchObject({ state: 'fail', reason: trustFix('o / r') });
    expect(checkResult('Result: pass')).toEqual({ ok: true });
  });
  // @req FR:reactor/sweep-driver/cloud.validate.none
  it('refuses a check of a repo with no open PR', async () => {
    const r = cloudRig({ pass: false });
    expect(await r.ex.validate('o/r')).toMatchObject({ state: 'fail', reason: 'Open a PR in this repo, then check again.' });
    expect(r.calls.some((c) => c.cmd === 'claude')).toBe(false);
  });
});

describe('cloud routes', () => {
  /** Calls a route with a fake request and answer. */
  async function call(routes: ReturnType<typeof createCloudRoutes>, method: string, path: string, body?: unknown) {
    const { Readable } = await import('node:stream');
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path });
    let status = 0;
    let text = '';
    const res = { writeHead: (s: number) => { status = s; }, end: (t: string) => { text = t; } };
    const handled = await routes.handle(req as never, res as never, path);
    return { handled, status, body: text ? JSON.parse(text) as unknown : undefined };
  }
  // @req FR:reactor/sweep-driver/cloud.validate
  // @req FR:reactor/sweep-driver/cloud.validate.keep
  // @req FR:reactor/sweep-driver/cloud.track.repoll
  it('answers the cloud state, starts a check on POST, and ends a waiting run with its late result', async () => {
    const r = cloudRig({ values: { 'queue.agent.cloudTimeoutMin': '5' } });
    const registry = createRegistry({ file: join(r.root, 'runs.json'), id: () => 'run9' });
    const run = registry.start({ key: 'o/r#7', kind: 'review', backend: 'cloud' });
    await r.ex.run(work(), r.ctx());
    registry.finish(run.id, 'gaveup', { error: 'No result in 5 min.' });
    let changes = 0;
    const routes = createCloudRoutes(r.ex, registry, () => { changes++; });
    expect(await call(routes, 'GET', '/api/cloud')).toMatchObject({ handled: true, status: 200, body: { repos: { 'o/r': { state: 'pass' } }, waiting: ['run9'] } });
    expect(await call(routes, 'POST', '/api/cloud/validate', { repo: 'bad repo' })).toMatchObject({ status: 400 });
    expect(await call(routes, 'POST', '/api/cloud/validate', { repo: 'n/none' })).toMatchObject({ status: 200, body: { state: 'fail' } });
    expect(await call(routes, 'POST', '/api/cloud/runs/run9/check')).toMatchObject({ status: 200, body: { found: false } });
    expect(await call(routes, 'POST', '/api/cloud/runs/zzz/check')).toMatchObject({ status: 404 });
    const late = cloudRig({ storeFile: join(r.root, 'cloud.json'), polls: [comment('run9')] });
    const lateRoutes = createCloudRoutes(late.ex, registry, () => { changes++; });
    expect(await call(lateRoutes, 'POST', '/api/cloud/runs/run9/check')).toMatchObject({ status: 200, body: { found: true } });
    expect(registry.get('run9')).toMatchObject({ status: 'done' });
    expect(registry.get('run9')!.error).toBeUndefined();
    expect(changes).toBeGreaterThan(0);
    expect(await call(routes, 'GET', '/api/other')).toMatchObject({ handled: false });
  });
});

describe('a quit while a cloud run waits', () => {
  // @req FR:reactor/sweep-driver/cloud.start.quit
  it('keeps the session and leaves the run active, so the next start opens no second session', async () => {
    const r = cloudRig();
    const ac = new AbortController();
    const ctx = r.ctx(ac.signal);
    const spawned = ctx.spawned;
    ctx.spawned = (i) => { spawned(i); ac.abort('shutdown'); };
    expect(await r.ex.run(work(), ctx)).toMatchObject({ status: 'cancelled', detached: true });
    expect(r.ex.state().sessions).toHaveLength(1);
  });
});
