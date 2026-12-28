import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { cliRunner, type LaunchSpec } from '../src/host/driver/runner';
import { causeOf, botEditCause, BOT_AUTHOR, EDIT_CAUSE } from '../src/host/driver/errors';
import { createStatusPlanner } from '../src/host/driver/status';
import { mayMergeOf } from '../src/host/driver/safety';
import { GUARD_NOTE } from '../src/host/driver/guard';
import type { Work } from '../src/host/driver/executor';

const work: Work = { id: 'q1', key: 'o/r#5', kind: 'loop', repoClass: 'catalyst', at: '2026-12-17T10:00:00Z' };
const spec = (): LaunchSpec => ({ prompt: 'P', cwd: '/w', allow: [], deny: [], env: { PATH: '/bin' }, work });
const line = (j: Record<string, unknown>) => `${JSON.stringify(j)}\n`;
const result = (text: string) => line({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'sess-1234567' });
const task = (subtype: string, id: string, type = 'local_agent') => line({ type: 'system', subtype, task_id: id, ...(subtype === 'task_started' ? { task_type: type } : {}) });

async function launch() {
  const c = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stdin: { write: () => void; end: () => void; on: () => void }; ended: boolean };
  c.pid = 4242; c.ended = false; c.stdout = new EventEmitter(); c.stdin = { write: () => undefined, end: () => { c.ended = true; }, on: () => undefined };
  const timers: (() => void)[] = [];
  const killed: number[] = [];
  const h = await cliRunner({ input: () => 'stream', platform: 'darwin', timer: (fn) => { timers.push(fn); return {}; }, kill: (p) => { killed.push(p); }, spawn: (() => { setTimeout(() => c.emit('spawn'), 0); return c; }) as never }).launch(spec());
  return { c, h, timers, killed, say: (l: string) => c.stdout.emit('data', Buffer.from(l)) };
}

describe('a run waits for its background agents', () => {
  // @req FR:reactor/sweep-driver/run.result.tasks
  it('keeps the input open and starts no stop while an agent works, then ends on the last result', async () => {
    const r = await launch();
    r.say(task('task_started', 'a1'));
    r.say(result('Round 1 review is running.'));
    expect(r.c.ended).toBe(false);
    expect(r.timers).toHaveLength(0);
    r.say(task('task_notification', 'a1'));
    expect(r.timers).toHaveLength(0);
    r.say(result('<loop>clean</loop>'));
    expect(r.c.ended).toBe(true);
    expect(r.timers).toHaveLength(1);
    r.c.emit('close', 0);
    expect(await r.h.done).toMatchObject({ ok: true, report: '<loop>clean</loop>' });
  });

  // @req FR:reactor/sweep-driver/run.result.tasks
  it('does not wait for a background command, which may be a server that never ends', async () => {
    const r = await launch();
    r.say(task('task_started', 'b1', 'local_bash'));
    r.say(result('Done.'));
    expect(r.c.ended).toBe(true);
    expect(r.timers).toHaveLength(1);
  });
});

describe('a step Reactor does itself never fails a run', () => {
  const use = line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'gh pr edit 5 --remove-label x' } }] } });
  const no = (text: string) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: `Reactor blocked this step: ${text}` }] } });
  // @req FR:reactor/sweep-driver/run.refused.soft
  it.each(['A run MUST NOT change labels. Reactor does that.', 'A run MUST NOT start a workflow, a codespace, or a cloud session.'])('goes on after: %s', async (why) => {
    const r = await launch();
    r.say(use); r.say(no(why));
    expect(r.killed).toEqual([]);
    r.say(line({ type: 'result', is_error: false, result: 'Done.', permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'gh pr edit 5' } }] }));
    r.c.emit('close', 0);
    expect(await r.h.done).toMatchObject({ ok: true });
  });
  // @req FR:reactor/sweep-driver/run.refused.soft
  it('tells a run before it starts not to try them', () => {
    expect(GUARD_NOTE).toMatch(/label/);
    expect(GUARD_NOTE).toMatch(/workflow/);
  });
});

describe('the owner asked for Autopilot', () => {
  const rows = [{ repo: 'o/r', number: 5, detail: {} }];
  // @req FR:reactor/sweep-driver/merge.label.owner
  it('lets the merge step read the PR though the board is older than the label', () => {
    expect(mayMergeOf(rows, [], 'o/r#5')).toBe(false);
    expect(mayMergeOf(rows, [{ key: 'O/R#5', origin: 'autopilot' }], 'o/r#5')).toBe(true);
    expect(mayMergeOf(rows, [{ key: 'o/r#5', then: 'autopilot' }], 'o/r#5')).toBe(true);
    expect(mayMergeOf(rows, [{ key: 'o/r#6', origin: 'autopilot' }], 'o/r#5')).toBe(false);
  });
});

describe('a status update that cannot succeed', () => {
  const row = (talk: number): QueueRow => ({ url: 'u', repo: 'o/r', number: 4, title: 't', action: 'review' as never, reason: '', minutes: 1, collection: 'c', stale: true, group: 'pending' as never, detail: { subject: 's', head: 'a1', talk, author: 'dependabot' } }) as never;
  const list = (r: QueueRow): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'me', rows: [r], stalled: 0, hidden: 0 }) as never;

  // @req FR:reactor/sweep-driver/status.permanent
  it('names the cause, and the bot author that cannot be assigned', () => {
    expect(causeOf('  ↳ GitHub resource not found (GitHubPREditNotFound)', 'o/r')).toBe(EDIT_CAUSE);
    expect(BOT_AUTHOR.test('app/dependabot')).toBe(true);
    expect(BOT_AUTHOR.test('octocat')).toBe(false);
    expect(botEditCause('app/dependabot')).toMatch(/cannot assign dependabot.*fault of Catalyst/);
  });

  // @req FR:reactor/sweep-driver/status.permanent
  it('runs no more update of the PR, across restarts, until the PR changes', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-stuck-')), 's.json');
    let board = list(row(1));
    const make = () => createStatusPlanner({ board: () => board, catalyst: () => true, file });
    const p = make();
    p.block!('o/r#4');
    expect(p.pending()).toEqual([]);
    const next = make();
    expect(next.pending()).toEqual([]);
    expect(next.blocked!('O/R#4')).toBe(true);
    board = list(row(2));
    expect(next.pending()).toHaveLength(1);
    expect(next.blocked!('o/r#4')).toBe(false);
  });
});
