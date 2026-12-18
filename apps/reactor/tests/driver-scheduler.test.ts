import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { autoMs, COOLDOWN_MS, createScheduler } from '../src/host/driver/scheduler';

const row = (n: number, group: QueueRow['group'], updatedAt = '2026-12-17T09:00:00Z'): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group, detail: { subject: `PR ${n}`, updatedAt } });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });

function rig(opts: { values?: Record<string, string>; rows?: QueueRow[] } = {}) {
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
    busy: (key) => open.has(key),
    plan: async (key, kind) => ({ repoClass: 'catalyst', command: `/catalyst:pr-${kind} ${key.split('#')[1]}` }),
    lastRun: (key) => ran.get(key),
    now: () => t,
    log: (e, f) => logs.push([e, f]),
  });
  /** Starts and ends the item of a PR, as the driver does. */
  const run = (key: string, status: 'done' | 'cancelled' | 'gaveup' = 'done') => { s.started(key); s.ended(key, status); };
  return {
    s, values, logs, open, ran, run,
    kinds: () => s.pending().map((w) => `${w.kind}:${w.key}`),
    advance: (ms: number) => { t += ms; },
    setBoard: (rows: QueueRow[]) => { board = list(rows); },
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
   * @req FR:reactor/sweep-driver/auto.tick
   * @req FR:reactor/sweep-driver/auto.worklist
   * @req FR:reactor/sweep-driver/auto.map
   * @req FR:reactor/sweep-driver/auto.audit
   */
  it('adds the action of each group that needs one to its worklist, as work with no request, and skips a PR in a session', async () => {
    const inSession = { ...row(8, 'unreviewed'), detail: { subject: 's', agent: 'https://claude.ai/s/1' } };
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep-active'), row(3, 'review'), row(4, 'unreviewed'), row(5, 'autopilot'), row(6, 'autopilot-attention'), row(7, 'autopilot-draft'), row(9, 'autopilot-approved'), row(10, 'approval'), row(11, 'waiting'), inSession] });
    expect(await r.s.tick()).toEqual(['o/r#1', 'o/r#4', 'o/r#5', 'o/r#6', 'o/r#7', 'o/r#9']);
    expect(r.kinds()).toEqual(['sweep:o/r#1', 'review:o/r#4', 'sweep:o/r#5', 'sweep:o/r#6', 'sweep:o/r#7', 'sweep:o/r#9']);
    expect(r.s.pending()[1]).toMatchObject({ id: 'auto:o/r#4', key: 'o/r#4', kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 4' });
    expect(r.logs).toContainEqual(['driver.auto', { key: 'o/r#4', kind: 'review', group: 'unreviewed' }]);
  });
  // @req FR:reactor/sweep-driver/auto.changed
  it('adds a Needs Autopilot PR only when it changed after its last run, and a Pending sweep PR by the cooldown alone', async () => {
    const r = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z'), row(9, 'autopilot-approved', '2026-12-17T09:30:00Z'), row(1, 'sweep', '2026-12-17T08:00:00Z')] });
    for (const k of ['o/r#5', 'o/r#9', 'o/r#1']) r.ran.set(k, '2026-12-17T09:15:00Z');
    expect(await r.s.tick()).toEqual(['o/r#9', 'o/r#1']);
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
  it('adds nothing while paused, and empties the worklist when Auto-sweep is off', async () => {
    const p = rig();
    p.pause(true);
    expect(await p.s.tick()).toEqual([]);
    p.pause(false);
    expect(await p.s.tick()).toEqual(['o/r#1']);
    p.pause(true);
    await p.s.tick();
    expect(p.s.pending()).toHaveLength(1);
    p.values['queue.agent.auto'] = 'false';
    expect(await p.s.tick()).toEqual([]);
    expect(p.s.pending()).toEqual([]);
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
  it('does not add a PR whose last item was parked until the PR changes', async () => {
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
    r.s.ended('o/r#1', 'gaveup', 'The agent reported an error: boom.');
    expect(r.s.parked!()).toEqual([{ key: 'o/r#1', at: expect.any(String), retryAt: new Date(Date.parse(r.s.parked!()[0]!.at) + H).toISOString(), error: 'The agent reported an error: boom.' }]);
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
