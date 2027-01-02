import { describe, expect, it } from 'vitest';
import { activityOf, type ActivityInput } from '../src/host/driver/activity';

const KEY = 'acme/app#36';
const base = (o: Partial<ActivityInput> = {}): ActivityInput => ({ key: KEY, notes: [], requests: [], runs: [], decisions: [], comments: [], label: 'FH API #36', ...o });
const note = (at: string, action: string, text: string, extra: Record<string, unknown> = {}) => ({ at, key: KEY, kind: 'action' as const, action, text, outcome: 'done' as const, level: 'info' as const, ...extra });

// @req FR:reactor/chat/activity.feed
describe('the activity feed of a PR', () => {
  it('shows one row for a request that updates in place from requested to queued with a reason, to started, to done', () => {
    const at = '2026-12-26T10:00:00.000Z';
    const rq = (state: string, reason?: string, t = at) => ({ id: 'r1', kind: 'sweep', status: state === 'done' ? 'done' : 'queued', at, trail: [{ at: t, state: state as never, ...(reason ? { reason } : {}) }] });
    const step = (r: ReturnType<typeof rq>) => activityOf(base({ requests: [r] }));
    expect(step(rq('requested'))).toMatchObject([{ id: 'req:r1', kind: 'sweep', state: 'requested', actor: 'owner', text: 'Sweep requested', summary: 'Sweep requested' }]);
    expect(step(rq('held', 'Waiting for memory: 91% used', '2026-12-26T10:01:00.000Z'))[0]).toMatchObject({ id: 'req:r1', state: 'queued', reason: 'Waiting for memory: 91% used', ts: at, updated: '2026-12-26T10:01:00.000Z' });
    expect(step(rq('started'))[0]!.state).toBe('started');
    expect(step(rq('failed', 'The run failed'))[0]).toMatchObject({ state: 'failed', reason: 'The run failed' });
    expect(step(rq('dropped', 'The PR merged'))[0]).toMatchObject({ state: 'cancelled' });
    expect(step(rq('done'))).toHaveLength(1);
  });
  it('merges notes, runs, decisions, and saved notes in time order, and leaves out pin', () => {
    const f = activityOf(base({
      notes: [note('2026-12-26T10:05:00.000Z', 'snooze', 'FH API #36: Snoozed until Monday'), note('2026-12-26T10:06:00.000Z', 'pin', 'Pinned'), note('2026-12-26T10:07:00.000Z', 'refresh', 'Refreshed'), note('2026-12-26T10:08:00.000Z', 'tori', 'Tori: Requested a sweep on FH API #36')],
      runs: [{ id: 'u1', key: KEY, kind: 'sweep', backend: 'sdk', startedAt: '2026-12-26T10:02:00.000Z', endedAt: '2026-12-26T10:04:00.000Z', status: 'failed', error: 'The checks failed', servers: 0, attempt: 1 } as never],
      decisions: [{ id: 'q1', ask: 'Which release?', at: '2026-12-26T10:03:00.000Z' }],
      comments: [{ text: 'Use the old API.', at: '2026-12-26T10:01:00.000Z', delivery: 'delivered' }],
    }));
    expect(f.map((e) => e.id)).toEqual(['note:2026-12-26T10:01:00.000Z', 'run:u1', 'dec:q1', 'hist:2026-12-26T10:05:00.000Z:snooze', 'hist:2026-12-26T10:08:00.000Z:tori']);
    expect(f[0]).toMatchObject({ kind: 'message', state: 'delivered', actor: 'owner' });
    expect(f[1]).toMatchObject({ state: 'failed', reason: 'The checks failed', actor: 'agent' });
    expect(f[4]).toMatchObject({ actor: 'tori' });
  });
  it('never repeats a request as a History row, and a saved note keeps the id of its message in the thread', () => {
    const f = activityOf(base({
      requests: [{ id: 'r2', kind: 'review', status: 'queued', at: '2026-12-26T09:00:00.000Z', trail: [] }],
      notes: [note('2026-12-26T09:00:01.000Z', 'review', 'FH API #36: Requested a review')],
      comments: [{ text: 'Hi', at: '2026-12-26T09:30:00.000Z', delivery: 'seen' }],
    }));
    expect(f.map((e) => e.id)).toEqual(['req:r2', 'note:2026-12-26T09:30:00.000Z']);
    expect(f[1]!.state).toBe('acked');
  });
  it('keeps the other PRs out, and since keeps what began or changed after it', () => {
    const f = activityOf(base({ notes: [{ ...note('2026-12-26T10:00:00.000Z', 'snooze', 'x'), key: 'acme/app#37' }, note('2026-12-26T10:00:00.000Z', 'snooze', 'a'), note('2026-12-26T11:00:00.000Z', 'priority', 'b')] }), '2026-12-26T10:30:00.000Z');
    expect(f.map((e) => e.text)).toEqual(['b']);
  });
  it('carries who ended a request, and says no cause was recorded for an ended row with none', () => {
    const at = '2026-12-26T10:00:00.000Z';
    const f = activityOf(base({ requests: [{ id: 'a', kind: 'sweep', status: 'cancelled', at, trail: [{ at, state: 'cancelled', reason: 'You stopped it.', by: 'owner' }] }, { id: 'b', kind: 'review', status: 'cancelled', at, trail: [{ at, state: 'dropped' }] }] }));
    expect(f.find((e) => e.id === 'req:a')).toMatchObject({ state: 'cancelled', by: 'owner', reason: 'You stopped it.' });
    expect(f.find((e) => e.id === 'req:a')!.trail).toEqual([{ at, state: 'cancelled', reason: 'You stopped it.', by: 'owner' }]);
    const who = activityOf(base({ requests: [{ id: 'c', kind: 'sweep', status: 'cancelled', at, trail: [{ at, state: 'dropped', by: 'superseded' }] }] }));
    expect(who[0]).toMatchObject({ reason: 'Replaced by a newer request.', by: 'superseded' });
    const b = f.find((e) => e.id === 'req:b')!;
    expect(b).toMatchObject({ state: 'cancelled', noReason: true });
    expect(b.reason).toBeUndefined();
  });
  it('shows a failed note as failed with its cause and a held note as held', () => {
    const f = activityOf(base({ notes: [note('2026-12-26T10:00:00.000Z', 'rebase', 'FH API #36: Rebase failed', { outcome: 'failed', cause: 'A conflict' }), note('2026-12-26T10:01:00.000Z', 'draft-review', 'Held: You have a draft review')] }));
    expect(f).toMatchObject([{ state: 'failed', reason: 'A conflict' }, { state: 'held' }]);
  });
  it('shows a request and the run that served it as one row with the final state and a trail', () => {
    const at = '2026-12-26T10:00:00.000Z';
    const f = activityOf(base({
      requests: [{ id: 'r9', kind: 'sweep', status: 'cancelled', at, trail: [{ at, state: 'requested' }, { at: '2026-12-26T10:00:05.000Z', state: 'cancelled', reason: 'You stopped it.', by: 'owner' }] }],
      runs: [{ id: 'u9', key: KEY, kind: 'sweep', request: 'r9', backend: 'sdk', startedAt: '2026-12-26T10:00:02.000Z', endedAt: '2026-12-26T10:00:05.000Z', status: 'cancelled', error: 'You stopped it.', by: 'owner', servers: 0, attempt: 1 } as never],
    }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ id: 'req:r9', state: 'cancelled', by: 'owner', reason: 'You stopped it.' });
    expect(f[0]!.trail!.map((x) => x.state)).toEqual(['requested', 'started', 'cancelled']);
  });
  it('drops a row with no human label and reports it, and repeats of the same words in one minute', () => {
    const dropped: string[] = [];
    const f = activityOf(base({
      notes: [
        note('2026-12-26T10:00:00.000Z', 'mystery', 'FH API #36: Action'), note('2026-12-26T10:00:10.000Z', 'live', 'FH API #36: Flagged for a live test'),
        note('2026-12-26T10:00:20.000Z', 'live', 'FH API #36: Flagged for a live test'), note('2026-12-26T10:05:00.000Z', 'live', 'FH API #36: Flagged for a live test'),
        // Reactor tidying its own state says nothing. @req FR:reactor/chat/activity.voice
        note('2026-12-26T10:06:00.000Z', 'clear', 'FH API #36: Cleared the saved action'), note('2026-12-26T10:07:00.000Z', 'context', 'FH API #36: Saved the run report to the PR context.'),
      ],
    }), undefined, (n) => { dropped.push(n.text); });
    expect(f.map((e) => e.ts)).toEqual(['2026-12-26T10:00:10.000Z', '2026-12-26T10:05:00.000Z']);
    expect(dropped).toEqual(['FH API #36: Action']);
  });
  it('gives each row a one-line summary and a detail block of only what Reactor recorded, and never repeats the PR', () => {
    const at = '2026-12-26T10:00:00.000Z';
    const f = activityOf(base({
      requests: [{ id: 'r1', kind: 'sweep', status: 'cancelled', at, origin: 'run-now', command: '/catalyst:pr-sweep 36 autonomous', trail: [{ at, state: 'requested' }, { at: '2026-12-26T10:00:09.000Z', state: 'cancelled', reason: 'You stopped it.', by: 'owner' }] },
        { id: 'r2', kind: 'assist', status: 'queued', at: '2026-12-26T10:10:00.000Z', trail: [{ at: '2026-12-26T10:10:00.000Z', state: 'requested' }] }],
      runs: [{ id: 'u1', key: KEY, kind: 'sweep', request: 'r1', backend: 'sdk', startedAt: '2026-12-26T10:00:02.000Z', endedAt: '2026-12-26T10:00:09.000Z', status: 'cancelled', error: 'You stopped it.', by: 'owner', sessionId: 's-1', outcome: 'Fixed the lint errors.', command: '/catalyst:pr-sweep 36 autonomous', ranWith: 'claude -p', servers: 0, attempt: 1 } as never],
      notes: [note('2026-12-26T10:20:00.000Z', 'snooze', 'FH API #36: Snoozed until Monday')],
    }));
    const a = f.find((e) => e.id === 'req:r1')!;
    expect(a.summary).toBe('Sweep cancelled: You stopped it.');
    expect(a.detail).toEqual({ trigger: 'You, Run now', asked: '/catalyst:pr-sweep 36 autonomous', queuedAt: '2026-12-26T10:00:00.000Z', request: 'r1', startedAt: '2026-12-26T10:00:02.000Z', endedAt: '2026-12-26T10:00:09.000Z', durationMs: 7000, runId: 'u1', sessionId: 's-1', outcome: 'Fixed the lint errors.', ranWith: 'claude -p' });
    const b = f.find((e) => e.id === 'req:r2')!;
    expect(b.summary).toBe('Assist requested');
    expect(b.detail).toEqual({ asked: 'Assist', queuedAt: '2026-12-26T10:10:00.000Z', request: 'r2' });
    const n = f.find((e) => e.id.startsWith('hist:'))!;
    expect(n.text).toBe('Snoozed until Monday');
    expect(n.detail).toMatchObject({ trigger: 'You', asked: 'Snooze' });
    for (const e of f) { expect(e.summary).not.toMatch(/#36|FH API/); expect(e.text).not.toMatch(/#36|FH API/); expect(e.summary).not.toMatch(/^Action\b/); }
  });
});

// @req FR:reactor/chat/activity.place
describe('where the work of a PR ran', () => {
  const run = (id: string, backend: string, startedAt: string, extra: Record<string, unknown> = {}) => ({ id, key: KEY, kind: 'sweep', backend, status: 'done', startedAt, endedAt: startedAt, ...extra }) as never;
  it('marks the cloud run as one separator line with its session, and says once where the work went on', () => {
    const rows = activityOf(base({ runs: [
      run('c1', 'cloud', '2026-12-26T10:00:00.000Z', { status: 'failed', error: 'The cloud session is blocked.', url: 'https://claude.ai/code/session_1' }),
      run('l1', 'cli', '2026-12-26T11:00:00.000Z'),
      run('l2', 'cli', '2026-12-26T12:00:00.000Z'),
    ] }));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ separator: true, summary: 'Cloud run stopped', detail: { url: 'https://claude.ai/code/session_1' } });
    expect(rows.map((r) => r.before)).toEqual([undefined, 'Continued on this computer', undefined]);
    expect(rows[1]).not.toHaveProperty('separator');
  });
});

// @req FR:reactor/chat/activity.feed.chat-turn
it('adds no row for a chat turn that runs or ran well, and keeps one that failed', () => {
  const run = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, key: KEY, kind: 'chat', backend: 'sdk', startedAt: '2026-12-26T10:00:00.000Z', status, servers: 0, ...extra });
  const f = activityOf(base({ runs: [run('a', 'running'), run('b', 'done'), run('c', 'failed', { error: 'No network' })] as never }));
  expect(f.map((e) => e.id)).toEqual(['run:c']);
});
