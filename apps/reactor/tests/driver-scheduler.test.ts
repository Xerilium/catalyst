import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { autoMs, COOLDOWN_MS, createScheduler } from '../src/host/driver/scheduler';

const row = (n: number, group: QueueRow['group'] | 'sweep', updatedAt = '2026-12-17T09:00:00Z', act: { head?: string; talk?: number } = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group: group as QueueRow['group'], detail: { subject: `PR ${n}`, updatedAt, ...act } });
const list = (rows: QueueRow[], at = '2026-12-17T10:00:00Z'): QueueList => ({ v: 1, at, user: 'u', rows, stalled: 0, hidden: 0 });

function rig(opts: { values?: Record<string, string>; rows?: QueueRow[]; file?: string; cls?: 'catalyst' | 'other'; waits?: Set<string>; blocked?: Set<string> } = {}) {
  let t = Date.UTC(2026, 11, 17, 10);
  const values: Record<string, string> = { 'queue.agent.auto': 'true', ...(opts.values ?? {}) };
  let board = list(opts.rows ?? [row(1, 'sweep'), row(2, 'my-wip'), row(3, 'review')]);
  let paused = false;
  const open = new Set<string>();
  const ran = new Map<string, string>();
  const logs: [string, Record<string, unknown>][] = [];
  const sweeps: string[] = [];
  const s = createScheduler({
    onSweep: (e) => { sweeps.push(e.phase === 'start' ? 'start' : `finish ${e.result.changed}/${e.result.queued}/${e.result.errors}`); },
    values: () => values,
    ...(opts.waits ? { waitsOn: (key: string) => (opts.waits!.has(key) ? 'PR 57' : undefined) } : {}),
    ...(opts.blocked ? { checkBlocked: (key: string) => opts.blocked!.has(key) } : {}),
    paused: () => paused,
    board: () => board,
    busy: (key) => open.has(key),
    plan: async (key, kind) => ({ repoClass: opts.cls ?? 'other', command: `/catalyst:pr-${kind} ${key.split('#')[1]}` }),
    lastRun: (key) => ran.get(key),
    ...(opts.file ? { file: opts.file } : {}),
    now: () => t,
    log: (e, f) => logs.push([e, f]),
  });
  /** Starts and ends the item of a PR, as the driver does. */
  const run = (key: string, status: 'done' | 'cancelled' | 'gaveup' = 'done') => { s.started(key); s.ended(key, status); };
  return {
    s, values, logs, open, ran, run, sweeps,
    kinds: () => s.pending().map((w) => `${w.kind}:${w.key}`),
    advance: (ms: number) => { t += ms; },
    setBoard: (rows: QueueRow[], at?: string) => { board = list(rows, at); },
    setBoardRow: (n: number) => board.rows.find((x) => x.number === n)!,
    now: () => t,
    pause: (p: boolean) => { paused = p; },
  };
}

describe('Not reviewed is queued for a review', () => {
  // @req FR:reactor/sweep-driver/auto.noverdict
  it('queues a handled PR that has no verdict for one more review, and keeps the first review of a PR with no mark', async () => {
    const r = rig({ rows: [row(1, 'unreviewed', '2026-12-17T09:00:00Z', { head: 'h1', talk: 1 }), row(2, 'unreviewed', '2026-12-17T09:00:00Z', { head: 'h2', talk: 1 })] });
    const board = () => [row(1, 'unreviewed', '2026-12-17T09:00:00Z', { head: 'h1', talk: 1 }), row(2, 'unreviewed', '2026-12-17T09:00:00Z', { head: 'h2', talk: 1 })];
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard(board(), new Date(r.now()).toISOString());
    r.s.observe!();
    // A look: #1 was handled with no verdict and gets one more review; #2 has no mark and gets its first.
    expect((await r.s.tick()).sort()).toEqual(['o/r#1', 'o/r#2']);
    r.run('o/r#1');
    r.s.handled!('o/r#1');
    r.advance(2 * 60 * 60_000);
    r.setBoard(board(), new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(2 * 60 * 60_000);
    r.setBoard(board(), new Date(r.now()).toISOString());
    // The run left no verdict again, and the head is the same: it does not run a third time.
    expect(await r.s.tick()).not.toContain('o/r#1');
  });
});

describe('Auto-sweep and a draft review', () => {
  // @req FR:reactor/sweep-driver/auto.draft
  it('never queues an action for a PR with a draft review of the owner, drops its worklist item, and logs the reason once', async () => {
    const held = (n: number) => ({ ...row(n, 'sweep'), detail: { subject: 'x', updatedAt: '2026-12-17T09:00:00Z', draftReview: true } }) as QueueRow;
    const r = rig({ rows: [row(1, 'sweep'), held(2)] });
    expect(await r.s.fill()).toEqual(['o/r#1']);
    r.setBoard([held(1), held(2)]);
    expect(await r.s.fill()).toEqual([]);
    expect(r.s.pending()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(1))).toBe('You have a draft review');
    expect(r.logs.filter(([e]) => e === 'driver.auto.skipped').map(([, f]) => (f as { skipped: { reason: string }[] }).skipped.map((x) => x.reason))).toContainEqual(['You have a draft review', 'You have a draft review']);
  });
});

describe('Auto-sweep skips', () => {
  // @req FR:reactor/sweep-driver/auto.skipped
  it('logs each changed PR it did not queue with the reason, and counts the PRs with no change', async () => {
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep'), row(3, 'sweep'), row(4, 'autopilot')] });
    await r.s.fill();
    r.run('o/r#1');
    r.s.ended('o/r#2', 'gaveup', 'boom');
    r.logs.length = 0;
    r.advance(1000);
    await r.s.fill();
    const skipped = r.logs.find(([e]) => e === 'driver.auto.skipped')![1] as { skipped: { key: string; reason: string }[]; noChange: number };
    expect(skipped.skipped.find((x) => x.key === 'o/r#1')!.reason).toMatch(/^cooldown for another/);
    expect(skipped.noChange).toBe(1);
  });
});

describe('Auto-sweep author replies', () => {
  // @req FR:reactor/sweep-driver/auto.replied
  it('adds a review for a Waiting for the author PR whose author replied to the owner, and none when the owner spoke last', async () => {
    const replied = { ...row(1, 'changes'), detail: { subject: 'x', updatedAt: '2026-12-17T09:00:00Z', authorReplied: true } } as QueueRow;
    const r = rig({ rows: [replied, row(2, 'changes')] });
    expect(await r.s.fill()).toEqual(['o/r#1']);
    expect(r.kinds()).toEqual(['review:o/r#1']);
    expect(r.s.explain!(r.setBoardRow(2))).toBeUndefined();
  });
});

describe('Auto-sweep', () => {
  // @req FR:reactor/sweep-driver/sweep.state
  // @req FR:reactor/sweep-driver/sweep.state.last
  // @req FR:reactor/sweep-driver/sweep.state.history
  it('counts the PRs it looked at and found changed, keeps the result of the last sweep, and tells the host at each start and end', async () => {
    const r = rig();
    expect(r.s.sweep!().progress.running).toBe(false);
    expect(r.s.sweep!().last).toBeUndefined();
    const found = await r.s.tick();
    const x = r.s.sweep!();
    expect(x.progress).toMatchObject({ running: false, checked: 3, total: 3, changed: found.length });
    expect(x.last).toMatchObject({ changed: found.length, queued: found.length, errors: 0 });
    expect(r.sweeps).toEqual(['start', `finish ${found.length}/${found.length}/0`]);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  it('reads the interval in minutes, 1 to 120, default 20', () => {
    expect(autoMs({})).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '30' })).toBe(30 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '0' })).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '121' })).toBe(20 * 60_000);
  });
  /**
   * @req FR:reactor/sweep-driver/auto.tick
   * @req FR:reactor/sweep-driver/auto.worklist
   * @req FR:reactor/sweep-driver/auto.map
   * @req FR:reactor/sweep-driver/auto.audit
   */
  it('adds the action of each group that needs one to its worklist, as work with no request, and skips a PR in a session', async () => {
    const inSession = { ...row(8, 'unreviewed'), detail: { subject: 's', agent: 'https://claude.ai/s/1' } };
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'my-wip'), row(3, 'review'), row(4, 'unreviewed'), row(5, 'autopilot', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 }), row(6, 'autopilot-attention'), row(7, 'autopilot-draft'), row(9, 'autopilot-approved', '2026-12-17T09:00:00Z', { head: 'd1', talk: 0 }), row(10, 'approval'), row(11, 'waiting'), inSession] });
    // A Needs Autopilot PR that no run handled waits for its first change. @req FR:reactor/sweep-driver/auto.changed.first
    expect(await r.s.tick()).toEqual(['o/r#1', 'o/r#4']);
    expect(r.kinds()).toEqual(['sweep:o/r#1', 'review:o/r#4']);
    r.setBoard([row(1, 'sweep'), row(4, 'unreviewed'), row(5, 'autopilot', '2026-12-17T09:00:00Z', { head: 'b2', talk: 0 }), row(6, 'autopilot-attention'), row(7, 'autopilot-draft'), row(9, 'autopilot-approved', '2026-12-17T09:00:00Z', { head: 'd1', talk: 1 })], '2026-12-17T10:05:00Z');
    expect(await r.s.tick()).toEqual(['o/r#5', 'o/r#9']);
    expect(r.s.pending()[1]).toMatchObject({ id: 'auto:o/r#4', key: 'o/r#4', kind: 'review', repoClass: 'other', command: '/catalyst:pr-review 4' });
    expect(r.logs).toContainEqual(['driver.auto', { key: 'o/r#4', kind: 'review', group: 'unreviewed' }]);
  });
  // @req FR:reactor/sweep-driver/auto.handled.fallback
  it('with no mark, adds a PR in any group only when it was updated after the end of its last run', async () => {
    const r = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z'), row(9, 'autopilot-approved', '2026-12-17T09:30:00Z'), row(1, 'sweep', '2026-12-17T08:00:00Z')] });
    for (const k of ['o/r#5', 'o/r#9', 'o/r#1']) r.ran.set(k, '2026-12-17T09:15:00Z');
    expect(await r.s.tick()).toEqual(['o/r#9']);
  });
  /**
   * @req FR:reactor/sweep-driver/auto.handled
   * @req FR:reactor/sweep-driver/auto.handled.baseline
   * @req FR:reactor/sweep-driver/auto.handled.any
   */
  it('adds a handled PR again only for a new commit, review, or comment, never for a new label, and the run itself is no change', async () => {
    const r = rig({ rows: [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 2 }), row(4, 'sweep', '2026-12-17T09:00:00Z', { head: 'c1', talk: 0 })] });
    expect(await r.s.tick()).toEqual(['o/r#1', 'o/r#4']);
    for (const k of ['o/r#1', 'o/r#4']) { r.s.started(k); r.s.ended(k, 'done'); r.s.handled!(k); }
    // The first read after the runs shows their own commit and review: that is the baseline.
    r.advance(60_000);
    r.setBoard([row(1, 'sweep', '2026-12-17T10:01:00Z', { head: 'a2', talk: 3 }), row(4, 'sweep', '2026-12-17T10:01:00Z', { head: 'c1', talk: 1 })], new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS);
    // A new label moves the update time only.
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'a2', talk: 3 }), row(4, 'sweep', '2026-12-17T11:00:00Z', { head: 'c1', talk: 1 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual([]);
    // A new comment on #4 brings it back; #1 stays out.
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'a2', talk: 3 }), row(4, 'autopilot', '2026-12-17T11:05:00Z', { head: 'c1', talk: 2 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#4']);
  });
  // @req FR:reactor/sweep-driver/auto.handled.keep
  it('keeps the marks across restarts, and drops the mark of a PR that left the board', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rx-auto-')), 'auto.json');
    const a = rig({ file, rows: [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 }), row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })] });
    for (const k of ['o/r#1', 'o/r#2']) a.s.handled!(k);
    a.advance(60_000);
    a.setBoard([row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 }), row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })], new Date(a.now()).toISOString());
    a.s.observe!();
    const b = rig({ file, rows: [row(1, 'sweep', '2026-12-17T12:00:00Z', { head: 'a1', talk: 0 })] });
    b.advance(COOLDOWN_MS);
    expect(await b.s.tick()).toEqual([]);
    // #2 left the board, so its mark went with it.
    const c = rig({ file, rows: [row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })] });
    expect(await c.s.tick()).toEqual(['o/r#2']);
  });
  // @req FR:reactor/sweep-driver/auto.dedupe
  it('adds a PR once, and skips a PR that has an open request or a live run', async () => {
    const r = rig();
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.pending()).toHaveLength(1);
    const b = rig();
    b.open.add('o/r#1');
    expect(await b.s.tick()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  it('drops an item whose PR no longer needs its action', async () => {
    const r = rig();
    await r.s.tick();
    r.setBoard([row(1, 'waiting')]);
    await r.s.tick();
    expect(r.s.pending()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  it('waits for the interval between looks', async () => {
    const r = rig();
    expect(r.s.due()).toBe(true);
    await r.s.tick();
    expect(r.s.due()).toBe(false);
    r.advance(autoMs({}) - 1);
    expect(r.s.due()).toBe(false);
    r.advance(2);
    expect(r.s.due()).toBe(true);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  // @req FR:reactor/sweep-driver/switch.state.pause
  it('finds work while the queue is paused: a pause holds only the starts', async () => {
    const p = rig();
    p.pause(true);
    expect(await p.s.tick()).toEqual(['o/r#1']);
    await p.s.tick();
    expect(p.s.pending()).toHaveLength(1);
    p.pause(false);
    p.values['queue.agent.auto'] = 'false';
    p.setBoard([row(1, 'sweep'), row(4, 'sweep')]);
    expect(await p.s.fill()).toEqual(['o/r#4']);
    expect(p.s.pending().map((w) => w.key)).toEqual(['o/r#1', 'o/r#4']);
    // A fill is no timed sweep: it writes nothing to the History and does not move the next look.
    expect(p.sweeps).toHaveLength(4);
    expect(p.s.due()).toBe(false);
  });
  // @req FR:reactor/sweep-driver/auto.cooldown
  it('waits 60 minutes after the start of the last item of a PR', async () => {
    const r = rig();
    await r.s.tick();
    r.run('o/r#1');
    expect(r.s.pending()).toEqual([]);
    r.advance(COOLDOWN_MS - 1);
    expect(await r.s.tick()).toEqual([]);
    r.advance(2);
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.retries
  it('does not add a PR whose last item was waiting for the PR to change', async () => {
    const r = rig();
    await r.s.tick();
    r.run('o/r#1', 'gaveup');
    r.advance(COOLDOWN_MS - 1);
    expect(await r.s.tick()).toEqual([]);
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z')]);
    r.advance(2);
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/park
  it('adds a parked PR again after 1 hour, then 4 hours, then a day, and answers each parked PR with its error and next try', async () => {
    const r = rig();
    const H = 60 * 60_000;
    await r.s.tick();
    r.s.started('o/r#1');
    r.s.ended('o/r#1', 'gaveup', 'The AI reported an error: boom.');
    expect(r.s.parked!()).toEqual([{ key: 'o/r#1', at: expect.any(String), retryAt: new Date(Date.parse(r.s.parked!()[0]!.at) + H).toISOString(), error: 'The AI reported an error: boom.' }]);
    r.advance(H + 1);
    expect(await r.s.tick()).toEqual(['o/r#1']);
    // Parked again in a row: 4 hours, then a day.
    for (const wait of [4 * H, 24 * H, 24 * H]) {
      r.s.started('o/r#1');
      r.s.ended('o/r#1', 'gaveup');
      r.advance(wait - 2);
      expect(await r.s.tick()).toEqual([]);
      r.advance(2);
      expect(await r.s.tick()).toEqual(['o/r#1']);
    }
    // A run that ends well starts the waits over, and the PR leaves the list.
    r.s.started('o/r#1');
    r.s.ended('o/r#1', 'done');
    expect(r.s.parked!()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.audit
  it('logs an action it could not plan, and goes on with the next PR', async () => {
    const logs: [string, Record<string, unknown>][] = [];
    const s = createScheduler({ values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false, board: () => list([row(1, 'sweep'), row(4, 'sweep')]), busy: () => false, plan: async (key) => { if (key === 'o/r#1') throw new Error('No GitHub sign-in.'); return { repoClass: 'other' }; }, now: () => 0, log: (e, f) => logs.push([e, f]) });
    expect(await s.tick()).toEqual(['o/r#4']);
    expect(logs).toContainEqual(['driver.failure', { key: 'o/r#1', error: 'No GitHub sign-in.' }]);
  });
});

describe('Auto-sweep: check first, then AI', () => {
  /**
   * @req FR:reactor/sweep-driver/auto.sweep
   * @req FR:reactor/sweep-driver/auto.cooldown
   * @req FR:reactor/sweep-driver/auto.handled.any
   */
  it('runs the programmatic check of a changed PR in a Catalyst repo first, waits for a board read after it, and then starts an AI session only for a PR the board still shows an action for', async () => {
    const r = rig({ cls: 'catalyst', rows: [row(1, 'sweep'), row(2, 'sweep')] });
    expect(await r.s.tick()).toEqual(['o/r#1', 'o/r#2']);
    expect(r.s.pending().map((w) => w.kind)).toEqual(['update-status', 'update-status']);
    expect(r.logs).toContainEqual(['driver.auto', { key: 'o/r#1', kind: 'check', group: 'sweep' }]);
    // The checks run and end well. A check starts no cooldown and marks no PR as handled.
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'done');
    r.s.started('o/r#2'); r.s.ended('o/r#2', 'done');
    // Before a board read that is newer than the check, nothing starts.
    expect(await r.s.tick()).toEqual([]);
    // The next read shows #1 still needs an action, and #2 moved on to a group with none.
    r.advance(60_000);
    r.setBoard([row(1, 'sweep'), row(2, 'waiting')], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending()).toMatchObject([{ key: 'o/r#1', kind: 'sweep', repoClass: 'catalyst' }]);
    // The AI session ends well: the check state resets, so a later change starts at the check again.
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'done'); r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'a2', talk: 1 })], new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS + 1);
    r.setBoard([row(1, 'sweep', '2026-12-17T13:00:00Z', { head: 'z9', talk: 5 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending()[0]!.kind).toBe('update-status');
  });
  // @req FR:reactor/sweep-driver/auto.check.skip
  it('starts no second check for a PR in the same state as at its last clean check, and checks again when it changed or after 6 hours', async () => {
    const same = () => [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 1 })];
    const r = rig({ cls: 'catalyst', rows: same() });
    expect(await r.s.tick()).toEqual(['o/r#1']);
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'done');
    // A board read after the check: the PR still shows an action, so the AI step queues.
    r.advance(60_000);
    r.setBoard(same(), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending()[0]!.kind).toBe('sweep');
    // The PR leaves the worklist and comes back in the same state: no second check.
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'cancelled');
    r.advance(COOLDOWN_MS + 60_000);
    r.setBoard([row(1, 'waiting')], new Date(r.now()).toISOString());
    await r.s.tick();
    r.advance(60_000);
    r.setBoard(same(), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending()[0]!.kind).toBe('sweep');
    // A change of the head starts a check again.
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'cancelled');
    r.advance(COOLDOWN_MS + 60_000);
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'b2', talk: 1 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending()[0]!.kind).toBe('update-status');
  });
  // @req FR:reactor/sweep-driver/auto.sweep
  it('adds nothing for a PR that did not change, and starts no check for it', async () => {
    const r = rig({ cls: 'catalyst', rows: [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 })] });
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard([row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 })], new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS);
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.pending()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.retries
  it('parks a PR whose check failed for good, and does not start an AI session for it', async () => {
    const r = rig({ cls: 'catalyst' });
    await r.s.tick();
    r.s.started('o/r#1'); r.s.ended('o/r#1', 'gaveup', 'Catalyst 0.3.3 has no pr command.');
    expect(r.s.parked!()).toMatchObject([{ key: 'o/r#1', error: 'Catalyst 0.3.3 has no pr command.' }]);
    expect(await r.s.tick()).toEqual([]);
  });
});

describe('why a board row is not in the worklist', () => {
  // @req FR:reactor/sweep-driver/snapshot.why
  it('names the cause for each row the scheduler passes over, and none for a row it does not act on', async () => {
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep'), row(3, 'unreviewed'), row(4, 'paused'), row(5, 'sweep')] });
    const pick = (n: number) => r.s.explain!(r.setBoardRow(n));
    expect(pick(4)).toBeUndefined();
    // Before a look, the row waits for the first look.
    expect(pick(1)).toMatch(/next look/);
    await r.s.tick();
    expect(pick(1)).toMatch(/in the worklist/);
    r.open.add('o/r#2');
    r.run('o/r#1');
    r.advance(1000);
    // A started run holds the PR for a cooldown; a run on the PR holds it now.
    expect(pick(2)).toBe('a run on the PR');
    expect(pick(1)).toMatch(/cooldown/);
    // A PR that did not change since the run that handled it has nothing new.
    r.s.ended('o/r#5', 'done');
    r.s.handled!('o/r#5');
    expect(pick(5)).toMatch(/no change since/);
    // A PR that gave up waits for a change.
    r.s.ended('o/r#3', 'gaveup', 'x');
    expect(pick(3)).toBe('waiting for the PR to change');
  });
});

describe('an Autopilot PR the owner side must fix', () => {
  const blocked = (n: number, b: Record<string, unknown>, ci?: string) => ({ ...row(n, 'sweep'), detail: { subject: `P${n}`, head: 'h', talk: 1, blockers: b, ...(ci ? { ci } : {}) } }) as QueueRow;
  // @req FR:reactor/sweep-driver/auto.handled
  it.each([
    ['a merge conflict', { conflict: true }, undefined],
    ['an open thread', { threads: { count: 1 } }, undefined],
    ['a failing check', { checks: [{ name: 'x', state: 'fail' }] }, 'fail'],
  ])('queues a handled PR with %s again after the cooldown, though nothing changed since the run', async (_n, b, ci) => {
    const rows = () => [blocked(1, b, ci)];
    const r = rig({ rows: rows() });
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    r.s.observe!();
    // The fingerprint is the same as after the run, yet the conflict, thread, or check is the owner side's to fix.
    expect(r.s.explain!(r.setBoardRow(1))).toMatch(/cooldown|next look/);
    expect(r.s.explain!(r.setBoardRow(1))).not.toMatch(/no change/);
    r.advance(COOLDOWN_MS + 1000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.noop
  it('queues no new run for an owner-blocked PR whose last run changed nothing, until the PR shows a change', async () => {
    const rows = (head = 'h') => [{ ...blocked(1, { checks: [{ name: 'x', state: 'fail' }] }, 'fail'), detail: { subject: 'P1', head, talk: 1, ci: 'fail', blockers: { checks: [{ name: 'x', state: 'fail' }] } } } as unknown as QueueRow];
    const r = rig({ rows: rows() });
    expect(await r.s.tick()).toEqual(['o/r#1']);
    r.run('o/r#1');
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS + 1000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    // One more pass follows, as the plain command: no custom task, no lean model, no diff check. @req FR:reactor/sweep-driver/run.prompt.minimal
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.s.pending().find((w) => w.key === 'o/r#1')!.task).toBeUndefined();
    expect(r.s.pending().find((w) => w.key === 'o/r#1')!.lean).toBeUndefined();
    r.run('o/r#1');
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS + 1000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    // The targeted pass changed nothing too: no more runs, and no question from code.
    expect(r.s.explain!(r.setBoardRow(1))).toBe('the last run changed nothing');
    expect(await r.s.tick()).toEqual([]);
    // A push is a change: the PR is queued again.
    r.setBoard(rows('h2'), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.noop
  it('queues an owner-blocked PR again when the run changed the PR, such as with a push', async () => {
    const rows = (head: string) => [{ ...blocked(1, { conflict: true }), detail: { subject: 'P1', head, talk: 1, blockers: { conflict: true } } } as unknown as QueueRow];
    const r = rig({ rows: rows('h') });
    expect(await r.s.tick()).toEqual(['o/r#1']);
    r.run('o/r#1');
    r.s.handled!('o/r#1');
    r.advance(60_000);
    r.setBoard(rows('pushed'), new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS + 1000);
    r.setBoard(rows('pushed'), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  it('still idles a handled PR that waits for CI, a review, or a merge', async () => {
    const rows = () => [{ ...row(1, 'sweep'), detail: { subject: 'P1', head: 'h', talk: 1, ci: 'pending', blockers: { checks: [{ name: 'x', state: 'pending' }] } } } as unknown as QueueRow, { ...row(2, 'sweep'), detail: { subject: 'P2', head: 'h', talk: 1 } } as QueueRow];
    const r = rig({ rows: rows() });
    r.s.handled!('o/r#1'); r.s.handled!('o/r#2');
    r.advance(60_000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS + 1000);
    r.setBoard(rows(), new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(1))).toMatch(/no change/);
  });
});

// @req FR:reactor/sweep-driver/auto.idle.never
describe('a PR the sweep acts on is queued or has a cause that ends', () => {
  const stuck = (n: number, extra: Record<string, unknown> = {}) => ({ ...row(n, 'sweep'), detail: { subject: `P${n}`, head: 'h', talk: 1, updatedAt: '2026-12-17T08:00:00Z', blockers: { threads: { count: 2 } }, ci: 'passing', ...extra } }) as unknown as QueueRow;
  // The real case: a run in the registry from before the marks, the PR not updated since, and open threads.
  it('queues an owner-blocked PR that only the registry knows a run for, and agrees with the explanation', async () => {
    const r = rig({ rows: [stuck(1), stuck(2)] });
    r.ran.set('o/r#1', '2026-12-17T09:00:00Z');
    expect(await r.s.tick()).toEqual(expect.arrayContaining(['o/r#1', 'o/r#2']));
    expect(r.s.explain!(r.setBoardRow(1))).toBe('in the worklist');
  });
  it('never says waits for the next look about a PR that a look would not queue', async () => {
    const r = rig({ rows: [stuck(1, { blockers: undefined, ci: 'pending' })] });
    r.ran.set('o/r#1', '2026-12-17T09:00:00Z');
    const why = r.s.explain!(r.setBoardRow(1));
    const queued = await r.s.tick();
    expect(queued.includes('o/r#1')).toBe(!/no change/.test(why ?? ''));
  });
});

// @req FR:reactor/sweep-driver/auto.idle.never
describe('no actionable PR rests with no cause', () => {
  it('queues or explains every row the sweep acts on, with a cause that is not a wait for the next look, over random boards', async () => {
    let seed = 11;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const groups = ['sweep', 'review', 'unreviewed', 'autopilot', 'changes', 'waiting', 'my-wip'] as const;
    for (let round = 0; round < 25; round++) {
      const rows = Array.from({ length: 8 }, (_, i) => {
        const g = groups[rnd(groups.length)]!;
        const blockers = rnd(2) ? { threads: { count: 1 + rnd(4) } } : rnd(2) ? { checks: [{ name: 'x', state: rnd(2) ? 'fail' : 'pending' }] } : rnd(3) === 0 ? { conflict: true } : undefined;
        return { ...row(i + 1, g, '2026-12-17T08:00:00Z'), detail: { subject: `P${i}`, head: `h${rnd(2)}`, talk: rnd(3), updatedAt: '2026-12-17T08:00:00Z', ci: rnd(2) ? 'passing' : 'pending', ...(blockers ? { blockers } : {}) } } as unknown as QueueRow;
      });
      const r = rig({ rows });
      for (let i = 1; i <= 8; i++) { const k = rnd(4); if (k === 0) r.ran.set(`o/r#${i}`, '2026-12-17T09:00:00Z'); if (k === 1) { r.s.handled!(`o/r#${i}`); } }
      r.advance(90_000);
      r.setBoard(rows, new Date(r.now()).toISOString());
      r.s.observe!();
      await r.s.fill();
      const queued = new Set(r.s.pending().map((w) => w.key.toLowerCase()));
      for (const x of rows) {
        const key = `${x.repo}#${x.number}`;
        const why = r.s.explain!(x);
        if (why === undefined) continue;
        if (queued.has(key.toLowerCase())) { expect(why).toBe('in the worklist'); continue; }
        expect(why, `${key} ${x.group} round ${round}`).not.toMatch(/waits for the next look/);
      }
    }
  });
});

// @req FR:reactor/sweep-driver/auto.idle.label
describe('an Autopilot PR with a Needs label never idles on a mark', () => {
  const labelled = (n: number, extra: Record<string, unknown> = {}) => ({ ...row(n, 'sweep'), detail: { subject: `P${n}`, head: 'h', talk: 1, updatedAt: '2026-12-17T08:00:00Z', ci: 'passing', labelKey: 'needs: attention|status: autopilot', blockers: { stale: true }, ...extra } }) as unknown as QueueRow;
  const settle = (r: ReturnType<typeof rig>, rows: QueueRow[]) => { r.advance(60_000); r.setBoard(rows, new Date(r.now()).toISOString()); r.s.observe!(); r.advance(COOLDOWN_MS + 1000); r.setBoard(rows, new Date(r.now()).toISOString()); };
  it('queues a PR that has a mark from first sight and no run on record, whatever its fingerprint says', async () => {
    // The PR was in Needs Autopilot when first seen (a mark, no run), then got the Autopilot label.
    const rows = [labelled(1)];
    const r = rig({ rows: [{ ...labelled(1), group: 'autopilot' } as QueueRow] });
    expect(await r.s.fill()).toEqual([]);
    r.setBoard(rows);
    expect(await r.s.fill()).toEqual(['o/r#1']);
    expect(r.s.explain!(r.setBoardRow(1))).toBe('in the worklist');
  });
  it('runs a PR with a Needs label and no blocker once more after a run that changed nothing, then names the cause and queues no third run', async () => {
    const rows = [labelled(1)];
    const r = rig({ rows });
    expect(await r.s.tick()).toEqual(['o/r#1']);
    r.run('o/r#1'); r.s.handled!('o/r#1');
    settle(r, rows);
    // The label is still there and the run changed nothing: the cause shows, with no second pass aimed at blockers that do not exist.
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(1))).toBe('the last run changed nothing');
    // A push is a change.
    r.setBoard([labelled(1, { head: 'h2' })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  it('idles a PR with the label that waits for a pending check or a reviewer, and a PR with no label after its run', async () => {
    const rows = [labelled(1, { ci: 'pending' }), labelled(2, { waitingReview: true }), { ...row(3, 'sweep'), detail: { subject: 'P3', head: 'h', talk: 1, updatedAt: '2026-12-17T08:00:00Z' } } as unknown as QueueRow];
    const r = rig({ rows });
    for (const k of ['o/r#1', 'o/r#2', 'o/r#3']) { r.run(k); r.s.handled!(k); }
    settle(r, rows);
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(1))).toMatch(/no change/);
  });
});

// @req FR:reactor/sweep-driver/auto.handled
describe('an Autopilot PR is queued by need, not by change', () => {
  // The shape of a clean PR: mergeable, green, a Needs: Attention label, no blocker, no run on record, a mark from first sight.
  const clean = (extra: Record<string, unknown> = {}, group: QueueRow['group'] | 'sweep' = 'sweep') => ({ ...row(36, group), detail: { subject: 'P36', head: 'h', talk: 0, updatedAt: '2026-12-17T08:00:00Z', ci: 'passing', labelKey: 'needs: attention|status: autopilot', blockers: { stale: true }, ...extra } }) as unknown as QueueRow;
  it('queues the clean PR with a Needs label and no run on record, then asks the owner once the run changed nothing', async () => {
    const r = rig({ rows: [clean({}, 'autopilot')] });
    await r.s.fill();
    r.setBoard([clean()]);
    expect(await r.s.fill()).toEqual(['o/r#36']);
    r.run('o/r#36'); r.s.handled!('o/r#36');
    r.advance(60_000); r.setBoard([clean()], new Date(r.now()).toISOString()); r.s.observe!();
    r.advance(COOLDOWN_MS + 1000); r.setBoard([clean()], new Date(r.now()).toISOString());
    expect(await r.s.fill()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(36))).toBe('the last run changed nothing');
  });
  it('idles only on a named gate or a settled run: a running check, a required reviewer, or an ended run with nothing changed', async () => {
    const rows = [clean({ ci: 'pending' }), { ...clean({ waitingReview: 'bob' }), number: 37 }, { ...clean({ labelKey: 'status: autopilot' }), number: 38 }] as QueueRow[];
    const r = rig({ rows });
    for (const k of ['o/r#36', 'o/r#37', 'o/r#38']) { r.run(k); r.s.handled!(k); }
    r.advance(60_000); r.setBoard(rows, new Date(r.now()).toISOString()); r.s.observe!();
    r.advance(COOLDOWN_MS + 1000); r.setBoard(rows, new Date(r.now()).toISOString());
    expect(await r.s.fill()).toEqual([]);
    expect(r.s.explain!(r.setBoardRow(36))).toMatch(/waits for a running check/);
    expect(r.s.explain!(r.setBoardRow(37))).toMatch(/waits for a required reviewer/);
    expect(r.s.explain!(r.setBoardRow(38))).toBe('no change since the run that handled it');
  });
  it('queues a PR that has no run on record, whatever its labels, so a green PR is never idle with nothing done', async () => {
    const rows = [clean({ labelKey: 'status: autopilot', blockers: undefined })];
    const r = rig({ rows: [{ ...clean({ labelKey: 'status: autopilot', blockers: undefined }), group: 'autopilot' } as QueueRow] });
    await r.s.fill();
    r.setBoard(rows);
    expect(await r.s.fill()).toEqual(['o/r#36']);
  });
});

// @req FR:reactor/queue/groups.sweep
// @req FR:reactor/sweep-driver/auto.merge
describe('where an open Autopilot PR belongs', () => {
  const ap = (n: number, detail: Record<string, unknown>) => ({ ...row(n, 'pending'), detail: { subject: `P${n}`, autopilot: true, head: 'h', talk: 1, updatedAt: '2026-12-17T08:00:00Z', ci: 'passing', ...detail } }) as unknown as QueueRow;
  const settle = (r: ReturnType<typeof rig>, rows: QueueRow[]) => { r.advance(60_000); r.setBoard(rows, new Date(r.now()).toISOString()); r.s.observe!(); r.advance(COOLDOWN_MS + 1000); r.setBoard(rows, new Date(r.now()).toISOString()); };
  it('queues a PR with 40 open threads and no run, with the time of the next sweep', () => {
    const rows = [ap(36, { blockers: { threads: { count: 40 } } })];
    const r = rig({ rows });
    expect(r.s.place!(rows[0]!)).toMatchObject({ place: 'queued', why: expect.stringMatching(/^next sweep in \d+ min$/) });
  });
  it('waits on a running check or a required reviewer, named, after its run', () => {
    const rows = [ap(1, { ci: 'pending' }), ap(2, { waitingReview: 'Roland' })];
    const r = rig({ rows });
    r.run('o/r#1'); r.s.handled!('o/r#1'); r.run('o/r#2'); r.s.handled!('o/r#2');
    settle(r, rows);
    expect(r.s.place!(r.setBoardRow(1))).toMatchObject({ place: 'waiting', gate: 'a running check' });
    expect(r.s.place!(r.setBoardRow(2))).toMatchObject({ place: 'waiting', gate: 'a required reviewer (Roland)' });
  });
  it('sends a settled PR with no gate to the owner, never to a quiet group', () => {
    const rows = [ap(3, {})];
    const r = rig({ rows });
    r.run('o/r#3'); r.s.handled!('o/r#3');
    settle(r, rows);
    expect(r.s.place!(r.setBoardRow(3))).toMatchObject({ place: 'decision' });
  });
  it('merges an approved PR with no blocker, and sends it to the owner when the merge attempt changed nothing', async () => {
    const rows = [ap(4, { approved: true })];
    const r = rig({ rows });
    r.run('o/r#4'); r.s.handled!('o/r#4');
    settle(r, rows);
    // The merge is due: a sweep run ends in the guarded merge step.
    expect(r.s.place!(r.setBoardRow(4))).toMatchObject({ place: 'merge' });
    expect(await r.s.fill()).toEqual(['o/r#4']);
    r.run('o/r#4'); r.s.handled!('o/r#4');
    settle(r, rows);
    // It did not merge: the owner gets the cause.
    expect(r.s.place!(r.setBoardRow(4))).toMatchObject({ place: 'decision', cause: expect.stringMatching(/did not merge/) });
  });
});

// @req FR:reactor/sweep-driver/auto.feedback
describe('owner feedback gets a sweep whatever the draft state or the Autopilot label', () => {
  const fb = (n: number, group: QueueRow['group'], detail: Record<string, unknown>): QueueRow => ({ ...row(n, group), detail: { subject: `P${n}`, head: 'h', talk: 1, ...detail } }) as unknown as QueueRow;
  it('sweeps a PR with six open threads on the first look, and leaves a PR with no feedback idle', async () => {
    const rows = [fb(448, 'autopilot-attention', { blockers: { threads: { count: 6, outdated: 6 } } }), fb(449, 'autopilot-draft', { draft: true, blockers: { threads: { count: 2 } } }), fb(450, 'autopilot-draft', { draft: true })];
    const r = rig({ rows });
    await r.s.fill();
    expect(r.kinds().sort()).toEqual(['sweep:o/r#448', 'sweep:o/r#449']);
  });
});

describe('A PR that waits on another PR', () => {
  // @req FR:reactor/sweep-driver/depends
  it('gets no sweep, is placed in Waiting with the named gate, and sweeps after reset once the blocker is gone', async () => {
    const waits = new Set(['o/r#1']);
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep')], waits });
    expect(await r.s.fill()).toEqual(['o/r#2']);
    expect(r.s.place!(r.setBoardRow(1))).toMatchObject({ place: 'waiting', gate: 'PR 57' });
    waits.clear();
    r.s.reset!('o/r#1');
    expect(await r.s.fill()).toEqual(['o/r#1']);
  });
});

// @req FR:reactor/queue/groups.claims
describe('Autopilot PRs of the owner with work are queued, not waited on', () => {
  it('fills the worklist with a PR that has open threads and a PR whose check waited over an hour', async () => {
    const { createScheduler } = await import('../src/host/driver/scheduler');
    const row = (n: number, detail: object) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group: 'pending', detail: { subject: `PR ${n}`, autopilot: true, mine: true, updatedAt: '2026-12-17T09:00:00Z', ...detail } });
    const rows = [row(36, { ci: 'passing', labelKey: 'needs: attention|status: autopilot', blockers: { threads: { count: 71 } } }), row(32, { ci: 'pending', checksStuck: true })];
    const t = Date.UTC(2026, 11, 17, 10);
    const s = createScheduler({
      values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false,
      board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never,
      busy: () => false, plan: async (key, kind) => ({ repoClass: 'other', command: `/catalyst:pr-${kind} ${key.split('#')[1]}` }),
      now: () => t, log: () => undefined,
    });
    expect(s.place!(rows[1] as never)).not.toMatchObject({ place: 'waiting' });
    expect((await s.fill()).sort()).toEqual(['o/r#32', 'o/r#36']);
    expect(s.place!(rows[0] as never)).toMatchObject({ place: 'queued' });
  });
});

// @req FR:reactor/queue/groups.claims
describe('an approved Autopilot PR with an UNSTABLE merge state', () => {
  it('goes to Merge in the worklist, not to a wait on its running check', async () => {
    const { createScheduler } = await import('../src/host/driver/scheduler');
    const row = { url: 'https://github.com/o/r/pull/32', repo: 'o/r', number: 32, title: 'PR 32', action: 'sweep', reason: '', minutes: 0, collection: '', group: 'pending', detail: { subject: 'PR 32', autopilot: true, mine: true, approved: true, ci: 'pending', mergeState: 'UNSTABLE', updatedAt: '2026-12-17T09:00:00Z' } };
    const t = Date.UTC(2026, 11, 17, 10);
    const s = createScheduler({
      values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false,
      board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row], stalled: 0, hidden: 0 }) as never,
      busy: () => false, plan: async (key, kind) => ({ repoClass: 'other', command: `/catalyst:pr-${kind} ${key.split('#')[1]}` }),
      now: () => t, log: () => undefined,
    });
    expect(s.place!(row as never)).toMatchObject({ place: 'merge' });
    expect(await s.fill()).toEqual(['o/r#32']);
  });
});

describe('a check that can never succeed', () => {
  // @req FR:reactor/sweep-driver/status.permanent
  it('is skipped, so the action of the PR still runs', async () => {
    const r = rig({ cls: 'catalyst', rows: [row(1, 'sweep'), row(2, 'sweep')], blocked: new Set(['o/r#1']) });
    await r.s.tick();
    expect(r.s.pending().map((w) => `${w.key} ${w.kind}`)).toEqual(['o/r#1 sweep', 'o/r#2 update-status']);
  });
});

describe('the owner PR of a repo without Autopilot', () => {
  const mine = (n: number, detail: Record<string, unknown>): QueueRow => ({ ...row(n, 'pending'), detail: { subject: 't', mine: true, why: "Autopilot isn't available in this repo.", ...detail } as never });
  // @req FR:reactor/sweep-driver/auto.map
  it('sweeps the broken one that the board queues, and leaves any other pending row alone', async () => {
    const r = rig({ rows: [mine(1, { blockers: { conflict: true } }), mine(2, {}), row(3, 'pending')] });
    expect(await r.s.tick()).toEqual(['o/r#1']);
    expect(r.kinds()).toEqual(['sweep:o/r#1']);
  });
});
