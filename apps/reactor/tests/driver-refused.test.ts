import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { cliRunner, refusedError, streamParser, type LaunchSpec } from '../src/host/driver/runner';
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

describe('a refused command ends the run as failed', () => {
  // @req FR:reactor/sweep-driver/run.refused
  it('fails a run whose tool call needed approval, and names the command, though the agent said done', async () => {
    const r = await finish([use('t1', 'git rebase origin/dev'), refusal('t1', 'This command requires approval'), ok]);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ error: expect.stringContaining('git rebase origin/dev'), retryable: false });
    expect(r.ok === false && r.error).not.toMatch(/npm|pnpm|yarn/);
  });
  // @req FR:reactor/sweep-driver/run.refused
  it('fails on a permission_denials list in the result, and on a refusal by the guard', async () => {
    const a = await finish([line({ type: 'result', subtype: 'success', is_error: false, result: 'ok', permission_denials: [{ tool_name: 'Bash', tool_use_id: 't9', tool_input: { command: 'rm -rf build' } }] })]);
    expect(a).toMatchObject({ ok: false, error: expect.stringContaining('rm -rf build') });
    const b = await finish([use('t2', 'gh pr ready 5'), refusal('t2', 'Reactor blocked this step: A run MUST NOT mark a PR ready or close it.'), ok]);
    expect(b).toMatchObject({ ok: false, error: expect.stringContaining('gh pr ready 5') });
  });
  // @req FR:reactor/sweep-driver/run.refused
  it('names the tool when a non-Bash tool was refused, lists each command once, and shortens a long list', async () => {
    const denials = ['a', 'b', 'c', 'd', 'a'].map((n, i) => ({ tool_name: 'Bash', tool_use_id: `t${i}`, tool_input: { command: `cmd-${n}` } }));
    const r = await finish([line({ type: 'result', is_error: false, result: 'ok', permission_denials: [{ tool_name: 'Write', tool_input: { file_path: '/x/y.txt' } }, ...denials] })]);
    expect(r.ok).toBe(false);
    const e = r.ok === false ? r.error ?? '' : '';
    expect(e).toContain('Write /x/y.txt');
    expect(e.match(/cmd-a/g)).toHaveLength(1);
    expect(e).toMatch(/\+\d+ more/);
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
    expect(refusedError(p.s)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(refusedError(p.s)).toContain('curl');
  });
});
