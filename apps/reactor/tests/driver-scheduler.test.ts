import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { autoMs, COOLDOWN_MS, createScheduler } from '../src/host/driver/scheduler';

const row = (n: number, group: QueueRow['group'], updatedAt = '2026-12-17T09:00:00Z', act: { head?: string; talk?: number } = {}, repo = 'o/r'): QueueRow => ({ url: `https://github.com/${repo}/pull/${n}`, repo, number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group, detail: { subject: `PR ${n}`, updatedAt, ...act } });
const list = (rows: QueueRow[], at = '2026-12-17T10:00:00Z'): QueueList => ({ v: 1, at, user: 'u', rows, stalled: 0, hidden: 0 });

function rig(opts: { values?: Record<string, string>; rows?: QueueRow[]; file?: string } = {}) {
  let t = Date.UTC(2026, 11, 17, 10);
  const values: Record<string, string> = { 'queue.agent.auto': 'true', ...(opts.values ?? {}) };
  let board = list(opts.rows ?? [row(1, 'sweep'), row(2, 'sweep-active'), row(3, 'review')]);
  let paused = false;
  const open = new Set<string>();
  const ran = new Map<string, string>();
  const logs: [string, Record<string, unknown>][] = [];
  const s = createScheduler({
    values: () => values,
    paused: () => paused,
    board: () => board,
    busy: (repo) => open.has(repo),
    plan: async (repo) => ({ repoClass: 'catalyst', command: `/catalyst:pr-sweep ${repo}` }),
    lastRun: (key) => ran.get(key),
    ...(opts.file ? { file: opts.file } : {}),
    now: () => t,
    log: (e, f) => logs.push([e, f]),
  });
  /** Starts and ends the item of a repo, as the driver does. */
  const run = (key: string, status: 'done' | 'cancelled' | 'gaveup' = 'done') => { s.started(key); s.ended(key, status); };
  return {
    s, values, logs, open, ran, run,
    kinds: () => s.pending().map((w) => `${w.kind}:${w.key}`),
    advance: (ms: number) => { t += ms; },
    setBoard: (rows: QueueRow[], at?: string) => { board = list(rows, at); },
    now: () => t,
    pause: (p: boolean) => { paused = p; },
  };
}

describe('Auto-sweep', () => {
  // @req FR:reactor/sweep-driver/auto.tick
  it('reads the interval in minutes, 1 to 120, default 20', () => {
    expect(autoMs({})).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '30' })).toBe(30 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '0' })).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '121' })).toBe(20 * 60_000);
  });
  /**
   * @req FR:reactor/sweep-driver/auto.repo
   * @req FR:reactor/sweep-driver/auto.perpr
   * @req FR:reactor/sweep-driver/auto.worklist
   * @req FR:reactor/sweep-driver/auto.map
   * @req FR:reactor/sweep-driver/auto.audit
   */
  it('adds one repo-level sweep for each repo with a change, never an item for a PR, and skips a PR in a session', async () => {
    const inSession = { ...row(8, 'unreviewed'), detail: { subject: 's', agent: 'https://claude.ai/s/1' } };
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep-active'), row(3, 'review'), row(4, 'unreviewed'), row(5, 'autopilot', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 }), inSession, row(1, 'sweep', '2026-12-17T09:00:00Z', {}, 'o/q'), row(2, 'waiting', '2026-12-17T09:00:00Z', {}, 'o/z')] });
    expect(await r.s.tick()).toEqual(['o/r', 'o/q']);
    expect(r.s.pending()).toMatchObject([{ id: 'auto:o/r', key: 'o/r', kind: 'sweep', repoClass: 'catalyst', command: '/catalyst:pr-sweep o/r' }, { id: 'auto:o/q', key: 'o/q' }]);
    expect(r.s.pending().some((w) => w.key.includes('#'))).toBe(false);
    expect(r.logs).toContainEqual(['driver.auto', { key: 'o/r', kind: 'sweep', group: 'repo', prs: 3 }]);
  });
  // @req FR:reactor/sweep-driver/auto.changed.first
  it('adds nothing for a repo whose only PRs are Needs Autopilot that Reactor first saw, until one changes', async () => {
    const r = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })] });
    expect(await r.s.tick()).toEqual([]);
    r.setBoard([row(5, 'autopilot', '2026-12-17T10:30:00Z', { head: 'b2', talk: 0 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r']);
  });
  // @req FR:reactor/sweep-driver/auto.handled.fallback
  it('with no mark, adds a repo only when a PR was updated after the end of its last run', async () => {
    const r = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z'), row(9, 'autopilot-approved', '2026-12-17T09:30:00Z')] });
    for (const k of ['o/r#5', 'o/r#9']) r.ran.set(k, '2026-12-17T09:15:00Z');
    expect(await r.s.tick()).toEqual(['o/r']);
    const q = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z'), row(1, 'sweep', '2026-12-17T08:00:00Z')] });
    for (const k of ['o/r#5', 'o/r#1']) q.ran.set(k, '2026-12-17T09:15:00Z');
    expect(await q.s.tick()).toEqual([]);
  });
  /**
   * @req FR:reactor/sweep-driver/auto.handled
   * @req FR:reactor/sweep-driver/auto.handled.baseline
   * @req FR:reactor/sweep-driver/auto.handled.any
   */
  it('marks every PR of the repo when its sweep ends done, and adds the repo again only for a new commit, review, or comment, never for a new label', async () => {
    const r = rig({ rows: [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 2 }), row(4, 'unreviewed', '2026-12-17T09:00:00Z', { head: 'c1', talk: 0 })] });
    expect(await r.s.tick()).toEqual(['o/r']);
    r.s.started('o/r'); r.s.ended('o/r', 'done'); r.s.handled!('o/r');
    // The first read after the run shows its own commit and review: that is the baseline.
    r.advance(60_000);
    r.setBoard([row(1, 'sweep', '2026-12-17T10:01:00Z', { head: 'a2', talk: 3 }), row(4, 'unreviewed', '2026-12-17T10:01:00Z', { head: 'c1', talk: 1 })], new Date(r.now()).toISOString());
    r.s.observe!();
    r.advance(COOLDOWN_MS);
    // A new label moves the update time only.
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'a2', talk: 3 }), row(4, 'unreviewed', '2026-12-17T11:00:00Z', { head: 'c1', talk: 1 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual([]);
    // A new comment on one PR brings the repo back.
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z', { head: 'a2', talk: 3 }), row(4, 'unreviewed', '2026-12-17T11:05:00Z', { head: 'c1', talk: 2 })], new Date(r.now()).toISOString());
    expect(await r.s.tick()).toEqual(['o/r']);
  });
  // @req FR:reactor/sweep-driver/auto.handled.keep
  it('keeps the marks across restarts, and drops the mark of a PR that left the board', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rx-auto-')), 'auto.json');
    const a = rig({ file, rows: [row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 }), row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })] });
    a.s.handled!('o/r');
    a.advance(60_000);
    a.setBoard([row(1, 'sweep', '2026-12-17T09:00:00Z', { head: 'a1', talk: 0 }), row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })], new Date(a.now()).toISOString());
    a.s.observe!();
    const b = rig({ file, rows: [row(1, 'sweep', '2026-12-17T12:00:00Z', { head: 'a1', talk: 0 })] });
    b.advance(COOLDOWN_MS);
    expect(await b.s.tick()).toEqual([]);
    // #2 left the board, so its mark went with it.
    const c = rig({ file, rows: [row(2, 'sweep', '2026-12-17T09:00:00Z', { head: 'b1', talk: 0 })] });
    expect(await c.s.tick()).toEqual(['o/r']);
  });
  // @req FR:reactor/sweep-driver/auto.dedupe
  it('adds a repo once, and skips a repo that has an open request or a live run', async () => {
    const r = rig();
    expect(await r.s.tick()).toEqual(['o/r']);
    expect(await r.s.tick()).toEqual([]);
    expect(r.s.pending()).toHaveLength(1);
    const b = rig();
    b.open.add('o/r');
    expect(await b.s.tick()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  it('drops an item whose repo has no PR that counts', async () => {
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
  it('adds nothing while paused, and empties the worklist when Auto-sweep is off', async () => {
    const p = rig();
    p.pause(true);
    expect(await p.s.tick()).toEqual([]);
    p.pause(false);
    expect(await p.s.tick()).toEqual(['o/r']);
    p.pause(true);
    await p.s.tick();
    expect(p.s.pending()).toHaveLength(1);
    p.values['queue.agent.auto'] = 'false';
    expect(await p.s.tick()).toEqual([]);
    expect(p.s.pending()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.cooldown
  it('waits 60 minutes after the start of the last item of a repo', async () => {
    const r = rig();
    await r.s.tick();
    r.run('o/r');
    expect(r.s.pending()).toEqual([]);
    r.advance(COOLDOWN_MS - 1);
    expect(await r.s.tick()).toEqual([]);
    r.advance(2);
    expect(await r.s.tick()).toEqual(['o/r']);
  });
  // @req FR:reactor/sweep-driver/auto.retries
  it('does not add a repo whose last item was parked until a PR of it changes', async () => {
    const r = rig();
    await r.s.tick();
    r.run('o/r', 'gaveup');
    r.advance(COOLDOWN_MS - 1);
    expect(await r.s.tick()).toEqual([]);
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z')]);
    r.advance(2);
    expect(await r.s.tick()).toEqual(['o/r']);
  });
  // @req FR:reactor/sweep-driver/park
  it('adds a parked repo again after 1 hour, then 4 hours, then a day, and answers each parked repo with its error and next try', async () => {
    const r = rig();
    const H = 60 * 60_000;
    await r.s.tick();
    r.s.started('o/r');
    r.s.ended('o/r', 'gaveup', 'The agent reported an error: boom.');
    expect(r.s.parked!()).toEqual([{ key: 'o/r', at: expect.any(String), retryAt: new Date(Date.parse(r.s.parked!()[0]!.at) + H).toISOString(), error: 'The agent reported an error: boom.' }]);
    r.advance(H + 1);
    expect(await r.s.tick()).toEqual(['o/r']);
    for (const wait of [4 * H, 24 * H, 24 * H]) {
      r.s.started('o/r');
      r.s.ended('o/r', 'gaveup');
      r.advance(wait - 2);
      expect(await r.s.tick()).toEqual([]);
      r.advance(2);
      expect(await r.s.tick()).toEqual(['o/r']);
    }
    r.s.started('o/r');
    r.s.ended('o/r', 'done');
    expect(r.s.parked!()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.audit
  it('logs a sweep it could not plan, and goes on with the next repo', async () => {
    const logs: [string, Record<string, unknown>][] = [];
    const s = createScheduler({ values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false, board: () => list([row(1, 'sweep'), row(4, 'sweep', '2026-12-17T09:00:00Z', {}, 'o/q')]), busy: () => false, plan: async (repo) => { if (repo === 'o/r') throw new Error('No GitHub sign-in.'); return { repoClass: 'catalyst' as const }; }, now: () => Date.UTC(2026, 11, 17, 10), log: (e, f) => logs.push([e, f]) });
    expect(await s.tick()).toEqual(['o/q']);
    expect(logs).toContainEqual(['driver.failure', { key: 'o/r', error: 'No GitHub sign-in.' }]);
  });
});
