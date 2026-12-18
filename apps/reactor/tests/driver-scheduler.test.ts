import { describe, expect, it } from 'vitest';
import type { DispatchRequest, QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { autoMs, COOLDOWN_MS, createScheduler } from '../src/host/driver/scheduler';

const row = (n: number, group: QueueRow['group'], updatedAt = '2026-12-17T09:00:00Z'): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group, detail: { subject: `PR ${n}`, updatedAt } });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });

function rig(opts: { values?: Record<string, string>; rows?: QueueRow[] } = {}) {
  let t = Date.UTC(2026, 11, 17, 10);
  const values: Record<string, string> = { 'queue.agent.auto': 'true', ...(opts.values ?? {}) };
  let board = list(opts.rows ?? [row(1, 'sweep'), row(2, 'sweep-active'), row(3, 'review')]);
  let paused = false;
  const open = new Set<string>();
  const status = new Map<string, DispatchRequest['status']>();
  const swept: string[] = [];
  const kinds: string[] = [];
  let waiting = false;
  const ran = new Map<string, string>();
  const logs: [string, Record<string, unknown>][] = [];
  let n = 0;
  const s = createScheduler({
    values: () => values,
    paused: () => paused,
    board: () => board,
    busy: (key) => open.has(key),
    queue: async (key, kind) => { swept.push(key); kinds.push(`${kind}:${key}`); const id = `q${++n}`; status.set(id, 'queued'); return id; },
    waiting: () => waiting,
    lastRun: (key) => ran.get(key),
    status: (id) => status.get(id),
    now: () => t,
    log: (e, f) => logs.push([e, f]),
  });
  return {
    s, values, swept, kinds, logs, open, status,
    wait: (w: boolean) => { waiting = w; },
    ran,
    advance: (ms: number) => { t += ms; },
    setBoard: (rows: QueueRow[]) => { board = list(rows); },
    pause: (p: boolean) => { paused = p; },
  };
}

describe('Auto-sweep', () => {
  // @req FR:reactor/sweep-driver/auto.tick
  it('reads the interval in minutes, 1 to 120, default 10', () => {
    expect(autoMs({})).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '30' })).toBe(30 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '0' })).toBe(20 * 60_000);
    expect(autoMs({ 'queue.agent.autoMin': '121' })).toBe(20 * 60_000);
  });
  /**
   * @req FR:reactor/sweep-driver/auto.tick
   * @req FR:reactor/sweep-driver/auto.map
   * @req FR:reactor/sweep-driver/auto.audit
   */
  it('queues the action of each group that needs one, and skips a PR in a session', async () => {
    const inSession = { ...row(8, 'unreviewed'), detail: { subject: 's', agent: 'https://claude.ai/s/1' } };
    const r = rig({ rows: [row(1, 'sweep'), row(2, 'sweep-active'), row(3, 'review'), row(4, 'unreviewed'), row(5, 'autopilot'), row(6, 'autopilot-attention'), row(7, 'autopilot-draft'), row(9, 'autopilot-approved'), row(10, 'approval'), row(11, 'waiting'), inSession] });
    expect(await r.s.tick()).toEqual(['o/r#1', 'o/r#4', 'o/r#5', 'o/r#6', 'o/r#7', 'o/r#9']);
    expect(r.kinds).toEqual(['sweep:o/r#1', 'review:o/r#4', 'sweep:o/r#5', 'sweep:o/r#6', 'sweep:o/r#7', 'sweep:o/r#9']);
    expect(r.logs).toContainEqual(['driver.auto', { key: 'o/r#4', kind: 'review', group: 'unreviewed', request: 'q2' }]);
  });
  // @req FR:reactor/sweep-driver/auto.changed
  it('sweeps a Needs Autopilot PR only when it changed after its last run, and a Pending sweep PR by the cooldown alone', async () => {
    const r = rig({ rows: [row(5, 'autopilot', '2026-12-17T09:00:00Z'), row(9, 'autopilot-approved', '2026-12-17T09:30:00Z'), row(1, 'sweep', '2026-12-17T08:00:00Z')] });
    for (const k of ['o/r#5', 'o/r#9', 'o/r#1']) r.ran.set(k, '2026-12-17T09:15:00Z');
    expect(await r.s.tick()).toEqual(['o/r#9', 'o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.drain
  it('queues nothing new while a queued request waits', async () => {
    const r = rig();
    r.wait(true);
    expect(await r.s.tick()).toEqual([]);
    r.wait(false);
    r.advance(10 * 60_000);
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  it('waits for the interval between looks', async () => {
    const r = rig({ rows: [row(1, 'sweep'), row(4, 'sweep')] });
    await r.s.tick();
    r.status.set('q1', 'done');
    r.status.set('q2', 'done');
    r.advance(COOLDOWN_MS + 1);
    expect(await r.s.due()).toBe(true);
    await r.s.tick();
    expect(await r.s.due()).toBe(false);
    r.advance(autoMs({}) - 1);
    expect(await r.s.due()).toBe(false);
    r.advance(2);
    expect(await r.s.due()).toBe(true);
  });
  // @req FR:reactor/sweep-driver/auto.tick
  // @req FR:reactor/sweep-driver/switch.state.pause
  it('queues nothing while Auto-sweep is off or paused', async () => {
    const off = rig({ values: { 'queue.agent.auto': 'false' } });
    expect(await off.s.tick()).toEqual([]);
    const p = rig();
    p.pause(true);
    expect(await p.s.tick()).toEqual([]);
    p.pause(false);
    expect(await p.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.dedupe
  it('skips a PR that has an open request or a live run', async () => {
    const r = rig();
    r.open.add('o/r#1');
    expect(await r.s.tick()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.cooldown
  it('waits 60 minutes after the last sweep it queued for a PR', async () => {
    const r = rig();
    await r.s.tick();
    r.status.set('q1', 'done');
    r.advance(COOLDOWN_MS - 1);
    expect(await r.s.tick()).toEqual([]);
    r.advance(2);
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.retries
  it('does not queue a PR whose last scheduled sweep gave up until the PR changes', async () => {
    const r = rig();
    await r.s.tick();
    r.status.set('q1', 'failed');
    r.advance(COOLDOWN_MS + 1);
    expect(await r.s.tick()).toEqual([]);
    r.setBoard([row(1, 'sweep', '2026-12-17T11:00:00Z')]);
    expect(await r.s.tick()).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/auto.audit
  it('logs a sweep it could not queue, and goes on with the next PR', async () => {
    const logs: [string, Record<string, unknown>][] = [];
    const s = createScheduler({ values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false, board: () => list([row(1, 'sweep'), row(4, 'sweep')]), busy: () => false, waiting: () => false, queue: async (key) => { if (key === 'o/r#1') throw new Error('No GitHub sign-in.'); return 'q9'; }, status: () => undefined, now: () => 0, log: (e, f) => logs.push([e, f]) });
    expect(await s.tick()).toEqual(['o/r#4']);
    expect(logs).toContainEqual(['driver.failure', { key: 'o/r#1', error: 'No GitHub sign-in.' }]);
  });
});
