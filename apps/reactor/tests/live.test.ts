import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createLive, runCommand, testSteps, type LiveDeps, type ServerProc } from '../src/host/live';

const row = (n: number, group: QueueRow['group'] = 'live', repo = 'o/r'): QueueRow => ({ url: `https://github.com/${repo}/pull/${n}`, repo, number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group, detail: { subject: `PR ${n}` } });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });

function rig(o: { files?: Record<string, string>; body?: string; limit?: number; installFails?: string; now?: () => Date } = {}) {
  const hist: { action: string; what: string; outcome: string; cause?: string }[] = [];
  let board = list([row(1), row(2)]);
  const procs: { cmd: string; args: string[]; cwd: string; emit(t: string): void; exit(c: number | null): void; killed: boolean }[] = [];
  const cleaned: string[] = [];
  const timers: (() => void)[] = [];
  const deps: LiveDeps = {
    board: () => board,
    values: () => ({ 'queue.names': 'o/r=App' }),
    body: async () => o.body,
    ...(o.now ? { now: o.now } : {}),
    prepare: async (key) => ({ dir: `/w/${key.replace('#', '-')}`, cleanup: async () => { cleaned.push(key); } }),
    read: (_d, f) => (o.files ?? { 'package.json': JSON.stringify({ scripts: { dev: 'vite' } }) })[f],
    install: async () => (o.installFails ? { ok: false, error: o.installFails } : { ok: true }),
    runScript: (_d, s) => ({ cmd: 'pnpm', args: ['run', s] }),
    spawn: (cmd, args, cwd) => {
      let out: (t: string) => void = () => undefined; let ex: (c: number | null) => void = () => undefined;
      const p = { cmd, args, cwd, emit: (t: string) => out(t), exit: (c: number | null) => ex(c), killed: false };
      procs.push(p);
      const proc: ServerProc = { onOutput: (cb) => { out = cb; }, onExit: (cb) => { ex = cb; }, kill: async () => { p.killed = true; } };
      return proc;
    },
    limit: () => o.limit ?? 1,
    after: (fn) => { timers.push(fn); return () => undefined; },
    log: () => undefined,
    history: (e) => { hist.push({ action: e.action, what: e.what, outcome: e.outcome, ...(e.cause ? { cause: e.cause } : {}) }); },
  };
  return { deps, hist, live: createLive(deps), procs, cleaned, timers, setBoard: (rows: QueueRow[]) => { board = list(rows); } };
}

const withDetail = (r: QueueRow, d: Partial<NonNullable<QueueRow['detail']>>): QueueRow => ({ ...r, detail: { ...r.detail!, ...d } });

describe('a PR with a server gets a fix-up', () => {
  const body = '## Test plan\n- [ ] Open the page';
  // @req FR:reactor/sweep-driver/live.keep
  // @req FR:reactor/sweep-driver/live.priority
  it('keeps its server and slot while a comment or action of the owner is pending, and no other PR takes the slot', async () => {
    const r = rig({ body });
    await r.live.tick();
    r.procs[0]!.emit('Local: http://localhost:5173/\n');
    // The owner comments: the PR sits in Pending, and the other PR is listed first.
    r.setBoard([row(2), withDetail(row(1, 'pending'), { pending: { kind: 'comment', at: 'x' } })]);
    await r.live.tick();
    expect(r.procs).toHaveLength(1);
    expect(r.procs[0]!.killed).toBe(false);
    expect(r.live.servers().map((s) => [s.key, s.state])).toEqual([['o/r#1', 'running'], ['o/r#2', 'queued']]);
    // The comment is done: the PR is back, with the same server.
    r.setBoard([row(1), row(2)]);
    await r.live.tick();
    expect(r.procs).toHaveLength(1);
    expect(r.live.servers()[0]).toMatchObject({ key: 'o/r#1', state: 'running', url: 'http://localhost:5173/' });
  });
  // @req FR:reactor/sweep-driver/live.keep
  it('stops the server of a PR the owner marks done', async () => {
    const r = rig({ body });
    await r.live.tick();
    r.setBoard([withDetail(row(1, 'pending'), { pending: { kind: 'done', at: 'x' } })]);
    await r.live.tick();
    expect(r.procs[0]!.killed).toBe(true);
    expect(r.live.servers()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/live.restart
  // @req FR:reactor/sweep-driver/live.ack
  it('restarts the server on the new commit in the same slot, and acknowledges the fix on the PR', async () => {
    const r = rig({ body });
    r.setBoard([withDetail(row(1), { head: 'aaaaaaa1' }), row(2)]);
    await r.live.tick();
    r.procs[0]!.emit('Local: http://localhost:5173/\n');
    expect(r.live.servers()[0]).toMatchObject({ key: 'o/r#1', head: 'aaaaaaa1' });
    r.setBoard([withDetail(row(1, 'pending'), { head: 'bbbbbbb2', pending: { kind: 'comment', at: 'x' } }), row(2)]);
    await r.live.tick();
    expect(r.procs[0]!.killed).toBe(true);
    expect(r.procs).toHaveLength(2);
    expect(r.live.servers().map((s) => [s.key, s.state, s.head]).sort()).toEqual([['o/r#1', 'starting', 'bbbbbbb2'], ['o/r#2', 'queued', undefined]]);
    const rep = r.live.reports().get('https://github.com/o/r/pull/1');
    expect(rep?.ack?.text).toBe('Your fix is in: The PR moved to bbbbbbb, and the server restarted on it.');
    // The comment run ends: the fix ack stays, and the PR leaving the group drops it.
    r.live.acked('o/r#1', 'Your comment was handled.');
    expect(r.live.reports().get('https://github.com/o/r/pull/1')?.ack?.text).toMatch(/Your fix is in/);
    r.setBoard([row(2)]);
    await r.live.tick();
    expect(r.live.reports().get('https://github.com/o/r/pull/1')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/live.ack
  it('acknowledges a handled comment on a PR with a server', async () => {
    const r = rig({ body });
    await r.live.tick();
    r.setBoard([withDetail(row(1, 'pending'), { pending: { kind: 'comment', at: 'x' } })]);
    await r.live.tick();
    r.live.acked('o/r#1', 'Your comment was handled.');
    expect(r.live.reports().get('https://github.com/o/r/pull/1')?.ack).toMatchObject({ text: 'Your comment was handled.' });
  });
});

describe('live test servers', () => {
  // @req FR:reactor/sweep-driver/live.started
  it('stamps the start time of a server', async () => {
    const a = rig({ body: '## Test plan\n- [ ] Open the page', now: () => new Date('2026-12-19T10:00:00Z') });
    await a.live.tick();
    expect(a.live.servers()[0]).toMatchObject({ state: 'starting', startedAt: '2026-12-19T10:00:00.000Z' });
  });
  // @req FR:reactor/sweep-driver/live.address
  it('answers an address the pane can open: no colour codes, and localhost for 0.0.0.0', async () => {
    const a = rig({ body: '## Test plan\n- [ ] Open the page' });
    await a.live.tick();
    a.procs[0]!.emit('  \u001b[32m\u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n');
    expect(a.live.servers()[0]).toMatchObject({ state: 'running', url: 'http://localhost:5173/' });
    const b = rig({ body: '## Test plan\n- [ ] Open the page' });
    await b.live.tick();
    b.procs[0]!.emit('Listening on http://0.0.0.0:3000\n');
    expect(b.live.servers()[0]).toMatchObject({ state: 'running', url: 'http://localhost:3000' });
  });
  /**
   * @req FR:reactor/sweep-driver/live
   * @req FR:reactor/sweep-driver/live.limit
   * @req FR:reactor/sweep-driver/live.stop
   */
  it('starts one server at a time, queues the rest, and starts the next when a PR leaves the group', async () => {
    const r = rig({ body: '## Test plan\n- [ ] Open the page\n- [ ] Click Save' });
    await r.live.tick();
    expect(r.procs).toHaveLength(1);
    expect(r.procs[0]).toMatchObject({ cmd: 'pnpm', args: ['run', 'dev'], cwd: '/w/o/r-1' });
    expect(r.hist).toEqual([]);
    expect(r.live.servers()).toMatchObject([{ key: 'o/r#1', state: 'starting', steps: ['Open the page', 'Click Save'] }, { key: 'o/r#2', state: 'queued', note: 'Waiting for a free server. 1 at a time.' }]);
    r.procs[0]!.emit('  VITE ready\n  Local: http://localhost:5173/\n');
    expect(r.live.servers()[0]).toMatchObject({ state: 'running', url: 'http://localhost:5173/' });
    expect([...r.live.reports().values()]).toMatchObject([{ serverState: 'running', server: 'http://localhost:5173/', pinned: true, steps: ['Open the page', 'Click Save'] }, { serverState: 'queued' }]);
    // PR 1 leaves Needs live test: its server stops, and PR 2 starts.
    r.setBoard([row(1, 'waiting'), row(2)]);
    await r.live.tick();
    expect(r.procs[0]!.killed).toBe(true);
    expect(r.cleaned).toEqual(['o/r#1']);
    expect(r.procs).toHaveLength(2);
    expect(r.live.servers().map((s) => s.key)).toEqual(['o/r#2']);
    // @req FR:reactor/sweep-driver/context.history.complete
    expect(r.hist).toEqual([{ action: 'live', what: 'Live test server start', outcome: 'done' }, { action: 'live', what: 'Live test server stop', outcome: 'done' }]);
  });
  // @req FR:reactor/sweep-driver/live.limit
  it('runs as many servers as the limit allows', async () => {
    const r = rig({ limit: 2 });
    await r.live.tick();
    expect(r.procs).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/live.command
  it('names what is missing when the repo has no run command, and when the install or the server fails', async () => {
    const none = rig({ files: { 'package.json': JSON.stringify({ scripts: { test: 'vitest' } }) } });
    await none.live.tick();
    expect(none.procs).toHaveLength(0);
    expect(none.live.servers()[0]).toMatchObject({ state: 'blocked', note: 'App has no run command, so Reactor cannot start a live test. Test this PR yourself.' });
    expect(none.cleaned).toContain('o/r#1');
    const inst = rig({ installFails: 'No network.' });
    await inst.live.tick();
    expect(inst.live.servers()[0]).toMatchObject({ state: 'blocked', note: 'Reactor could not install the dependencies of App: No network.' });
    const crash = rig();
    await crash.live.tick();
    crash.procs[0]!.exit(1);
    await Promise.resolve();
    expect(crash.live.servers()[0]).toMatchObject({ state: 'blocked', note: 'The server for App 1 stopped with exit code 1.' });
    const quiet = rig();
    await quiet.live.tick();
    quiet.timers[0]!();
    await Promise.resolve();
    expect(quiet.live.servers()[0]!.note).toContain('printed no address');
  });
  // @req FR:reactor/sweep-driver/live.command
  it('takes the run command from the Catalyst config first, then the dev, start, or run script', () => {
    expect(runCommand((f) => (f === '.xe/config/catalyst.json' ? '{"live":{"command":"make serve"}}' : '{"scripts":{"dev":"x"}}'))).toEqual({ config: 'make serve' });
    expect(runCommand((f) => (f === 'package.json' ? '{"scripts":{"start":"a","run":"b"}}' : undefined))).toEqual({ script: 'start' });
    expect(runCommand(() => undefined)).toEqual({});
  });
  // @req FR:reactor/sweep-driver/live.plan
  it('reads the test steps from the test plan of the PR body, else any checklist, else says there is no plan', async () => {
    expect(testSteps('Intro\n\n## Testing\n1. Do a\n2. Do b\n\n## Notes\n- not a step')).toEqual(['Do a', 'Do b']);
    expect(testSteps('Some text\n- [x] Checked thing\n- [ ] Other thing')).toEqual(['Checked thing', 'Other thing']);
    expect(testSteps('No plan here.')).toEqual([]);
    // A step keeps its sub-bullets as markdown, and its whole text. @req FR:reactor/sweep-driver/live.steps.shape
    expect(testSteps('## Test plan\n- [ ] Open the billing page and check the total for a US account\n  - Use the seed user\n  - Sign in first\n- [ ] Save')).toEqual(['Open the billing page and check the total for a US account\n- Use the seed user\n- Sign in first', 'Save']);
    const r = rig({ body: 'No plan here.' });
    await r.live.tick();
    expect([...r.live.reports().values()][0]).toMatchObject({ noTestPlan: true });
  });
});

describe('live test steps from the issue and the diff', () => {
  // @req FR:reactor/decisions/card.retired.live
  it('accepts by itself that a PR needs no live test, with no card', () => {
    expect(readFileSync(join(__dirname, '..', 'src', 'host', 'driver', 'host.ts'), 'utf8')).toContain('noLiveTest: (key, reason) => liveSteps.put(key, { none: reason, accepted: true })');
  });
  const make = async (body?: string) => {
    const { createSteps } = await import('../src/host/driver/steps');
    const steps = createSteps();
    const decided: string[] = [];
    const r = rig({ body });
    const live = createLive({ ...r.deps, steps, noLiveTest: (k, why) => { decided.push(`${k}: ${why}`); } });
    return { r, steps, live, decided };
  };
  // @req FR:reactor/sweep-driver/live.steps.derive
  it('starts no server while the PR has no steps: it asks for them and says so on the row, then starts with the derived steps', async () => {
    const { r, steps, live } = await make('Adds a test.');
    await live.tick();
    expect(steps.wanting()).toEqual(['o/r#1', 'o/r#2']);
    expect(r.procs).toHaveLength(0);
    expect(live.servers()[0]).toMatchObject({ key: 'o/r#1', state: 'queued', note: 'Reactor is writing the test steps of App 1 before it starts the server.' });
    steps.put('o/r#1', { steps: ['Open the page'] });
    await live.tick();
    expect(r.procs).toHaveLength(1);
    expect(live.servers()[0]).toMatchObject({ key: 'o/r#1', state: 'starting', steps: ['Open the page'] });
  });
  // @req FR:reactor/sweep-driver/live.steps.none
  it('starts no server and raises No live test needed when the AI finds no UI change, and says why when it gave no steps', async () => {
    const { r, steps, live, decided } = await make('Adds a test.');
    steps.put('o/r#1', { none: 'Only a test file changed.' });
    steps.put('o/r#2', { error: 'The AI session gave no steps.' });
    await live.tick();
    expect(r.procs).toHaveLength(0);
    expect(decided).toEqual(['o/r#1: Only a test file changed.']);
    expect(live.servers()).toMatchObject([{ key: 'o/r#1', state: 'blocked', noLiveTest: 'Only a test file changed.', note: 'No live test needed: Only a test file changed.' }, { key: 'o/r#2', state: 'blocked', note: 'Reactor could not write the test steps of App 2: The AI session gave no steps.' }]);
    // An accepted answer raises no second decision.
    steps.put('o/r#1', { none: 'Only a test file changed.', accepted: true });
    const again = await make('x');
    again.steps.put('o/r#1', { none: 'n', accepted: true });
    await again.live.tick();
    expect(again.decided).toEqual([]);
  });
});
