import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { MAX_REFUSALS, REFUSED_ERROR, cliRunner, streamParser, type LaunchSpec } from '../src/host/driver/runner';
import type { Work } from '../src/host/driver/executor';

const work: Work = { id: 'q1', key: 'o/r#5', kind: 'assist', repoClass: 'other', at: '2026-12-17T10:00:00Z' };
const spec = (): LaunchSpec => ({ prompt: 'P', cwd: '/w', allow: [], deny: [], env: { PATH: '/bin' }, work });

function child(pid = 4242) {
  const c = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stdin: { end: (t: string) => void; on: () => void } };
  c.pid = pid; c.stdout = new EventEmitter(); c.stdin = { end: () => undefined, on: () => undefined };
  return c;
}
const line = (j: Record<string, unknown>) => `${JSON.stringify(j)}\n`;
const use = (id: string, command: string) => line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
const refusal = (id: string, text: string) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: text }] } });
const ok = line({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: 'sess-1234567' });

/** Runs the fake child to the end and answers the result. */
async function finish(lines: string[], code = 0) {
  const c = child();
  const h = await cliRunner({ spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never }).launch(spec());
  for (const l of lines) c.stdout.emit('data', Buffer.from(l));
  c.emit('close', code);
  return h.done;
}

describe('a refused command does not end the run', () => {
  const many = (n: number, command = 'git rebase origin/dev') => Array.from({ length: n }, (_x, i) => [use(`t${i}`, `${command} ${i}`), refusal(`t${i}`, 'This command requires approval')]).flat();
  // @req FR:reactor/sweep-driver/run.refused
  // @req FR:reactor/sweep-driver/run.prompt.noask
  it('ends the run by its own result when the agent worked around a refusal', async () => {
    expect(await finish([...many(1), ok])).toMatchObject({ ok: true, report: 'Done.' });
    expect(await finish([use('t2', 'gh pr ready 5'), refusal('t2', 'Reactor blocked this step: A run MUST NOT mark a PR ready or close it.'), ok])).toMatchObject({ ok: true });
    expect(await finish([line({ type: 'result', subtype: 'success', is_error: false, result: 'ok', permission_denials: [{ tool_name: 'Bash', tool_use_id: 't9', tool_input: { command: 'rm -rf build' } }] })])).toMatchObject({ ok: true });
  });
  // @req FR:reactor/sweep-driver/run.refused
  it('stops the process tree when the agent keeps trying, and ends the run with one plain sentence', async () => {
    const c = child(4242);
    const signals: [number, string][] = [];
    const h = await cliRunner({ platform: 'linux', kill: (p: number, s: string) => { signals.push([p, s]); }, timer: () => undefined, spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never } as never).launch(spec());
    const lines = many(MAX_REFUSALS);
    for (const l of lines.slice(0, -1)) c.stdout.emit('data', Buffer.from(l));
    expect(signals).toEqual([]);
    c.stdout.emit('data', Buffer.from(lines.at(-1)!));
    expect(signals).toEqual([[-4242, 'SIGTERM']]);
    c.emit('close', null);
    const r = await h.done;
    expect(r).toMatchObject({ ok: false, retryable: false, error: REFUSED_ERROR });
    expect(r.ok === false && r.refused).toHaveLength(MAX_REFUSALS);
    expect(r.ok === false && r.error).not.toMatch(/Bash|git|npm|pnpm|yarn/);
  });
  // @req FR:reactor/sweep-driver/run.refused
  it('leaves a run with no refusal done, and an error with no refusal keeps its own words', async () => {
    expect(await finish([use('t1', 'git status'), line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }), ok])).toMatchObject({ ok: true });
    // A failed tool that is not a refusal is the agent's own business.
    expect(await finish([use('t1', 'npm test'), refusal('t1', 'Error: 3 tests failed'), ok])).toMatchObject({ ok: true });
    const err = await finish([line({ type: 'result', is_error: true, result: 'Credit balance is too low' })], 1);
    expect(err.ok === false && err.error).toContain('Credit balance is too low');
  });
  // @req FR:reactor/sweep-driver/run.refused
  it('hides a secret in the refused command', () => {
    const p = streamParser();
    p.push(use('t1', 'curl -H "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789" x'));
    p.push(refusal('t1', 'This command requires approval'));
    expect(JSON.stringify(p.s.refused)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(JSON.stringify(p.s.refused)).toContain('curl');
  });
});

describe('the arguments of a run in its own folder', () => {
  // @req FR:reactor/sweep-driver/switch.worktree
  it('skips the permission prompt only when the spec says so, and the deny list stays on the command line', async () => {
    const run = async (extra: Partial<LaunchSpec>) => {
      const seen: string[][] = [];
      const c = child();
      await cliRunner({ spawn: ((_cmd: string, args: string[]) => { seen.push(args); setTimeout(() => c.emit('spawn'), 0); return c; }) as never }).launch({ ...spec(), deny: ['Bash(gh pr merge:*)'], ...extra });
      return seen[0]!;
    };
    const on = await run({ bypass: true });
    expect(on.join(' ')).toContain('--permission-mode bypassPermissions');
    expect(on.join(' ')).toContain('--disallowedTools Bash(gh pr merge:*)');
    expect((await run({})).join(' ')).not.toContain('--permission-mode');
  });
});

describe('a process that stays after its result', () => {
  // @req FR:reactor/sweep-driver/run.result.exit
  it('is stopped after a short grace and ends with its result, so it never holds a slot', async () => {
    const c = child(4242);
    const signals: [number, string][] = [];
    const timers: (() => void)[] = [];
    const h = await cliRunner({ platform: 'linux', kill: (p: number, s: string) => { signals.push([p, s]); }, timer: (fn: () => void) => { timers.push(fn); return undefined; }, spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never } as never).launch(spec());
    c.stdout.emit('data', Buffer.from(ok));
    expect(timers).toHaveLength(1);
    expect(signals).toEqual([]);
    // The grace ends with the process still there.
    timers[0]!();
    expect(signals).toEqual([[-4242, 'SIGTERM']]);
    c.emit('close', null);
    expect(await h.done).toMatchObject({ ok: true, report: 'Done.' });
  });
  // @req FR:reactor/sweep-driver/run.result.exit
  it('stops nothing when the process exits on its own after the result', async () => {
    const c = child(4243);
    const signals: [number, string][] = [];
    const timers: (() => void)[] = [];
    const h = await cliRunner({ platform: 'linux', kill: (p: number, s: string) => { signals.push([p, s]); }, timer: (fn: () => void) => { timers.push(fn); return undefined; }, spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never } as never).launch(spec());
    c.stdout.emit('data', Buffer.from(ok));
    c.emit('close', 0);
    timers[0]?.();
    expect(signals).toEqual([]);
    expect(await h.done).toMatchObject({ ok: true });
  });
});
