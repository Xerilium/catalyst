import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { createStaleWip, STALE_WIP_MS } from '../src/host/driver/stale-wip';

const NOW = Date.UTC(2026, 11, 21, 12);
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const row = (n: number, d: Record<string, unknown> = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'my-wip', detail: { subject: `T${n}`, wip: true, wipAt: ago(30), headAt: ago(30), ...d } }) as never;

function rig(rows: QueueRow[], o: { running?: string[]; fails?: boolean } = {}) {
  const drops: string[] = [];
  const notes: Array<Record<string, unknown>> = [];
  let now = NOW;
  const list: QueueList = { v: 1, at: ago(0), user: 'u', rows, stalled: 0, hidden: 0 };
  const s = createStaleWip({
    board: () => list, now: () => now, wipLabel: () => 'Status: WIP', running: (k) => !!o.running?.includes(k),
    drop: async (k, l) => { drops.push(`${k} ${l}`); if (o.fails) throw new Error('no access'); return true; },
    record: (e) => notes.push(e),
  });
  return { s, drops, notes, at: (ms: number) => { now = ms; } };
}

describe('stale WIP label', () => {
  // @req FR:reactor/sweep-driver/stale.wip
  it('removes the WIP label of a PR with no commit in 24 hours, no run of Reactor and no session, and writes it to History', async () => {
    const r = rig([row(1), row(2, { wipAt: ago(2) }), row(3, { headAt: ago(3) }), row(4), row(5, { agent: 'https://claude.ai/code/x' }), row(6, { wip: false }), row(7, { headAt: undefined })], { running: ['o/r#4'] });
    expect(await r.s.sweep()).toEqual(['o/r#1']);
    expect(r.drops).toEqual(['o/r#1 Status: WIP']);
    expect(r.notes).toMatchObject([{ key: 'o/r#1', kind: 'action', action: 'wip', outcome: 'done', what: 'Removed the Status: WIP label: it was added 30 hours ago, and the last commit was 30 hours ago' }]);
  });
  // @req FR:reactor/sweep-driver/stale.wip.once
  it('tries a PR once an hour at most, and says why when it cannot remove the label', async () => {
    const r = rig([row(1)], { fails: true });
    expect(await r.s.sweep()).toEqual([]);
    expect(r.notes).toMatchObject([{ key: 'o/r#1', outcome: 'failed', cause: 'no access' }]);
    await r.s.sweep();
    expect(r.drops).toHaveLength(1);
    r.at(NOW + STALE_WIP_MS / 24 + 1);
    await r.s.sweep();
    expect(r.drops).toHaveLength(2);
  });
});

// @req FR:reactor/sweep-driver/wip.leak
describe('a WIP label that a run of Reactor added', () => {
  const T = (min: number) => new Date(NOW - min * 60_000).toISOString();
  function leak(rows: QueueRow[], runs: Record<string, { startedAt: string; endedAt?: string }[]>, running: string[] = []) {
    const drops: string[] = []; const notes: Array<Record<string, unknown>> = [];
    const list: QueueList = { v: 1, at: T(0), user: 'u', rows, stalled: 0, hidden: 0 };
    const s = createStaleWip({ board: () => list, now: () => NOW, wipLabel: () => 'Status: WIP', running: (k) => running.includes(k), runs: (k) => runs[k] ?? [], drop: async (k, l) => { drops.push(`${k} ${l}`); return true; }, record: (e) => notes.push(e) });
    return { s, drops, notes };
  }
  it('is removed once its run ended, however young the label, and the removal goes to History', async () => {
    const r = leak([row(1, { wipAt: T(20) })], { 'o/r#1': [{ startedAt: T(30), endedAt: T(10) }] });
    expect(await r.s.sweep()).toEqual(['o/r#1']);
    expect(r.notes).toMatchObject([{ key: 'o/r#1', outcome: 'done', what: 'Removed the Status: WIP label: a run of Reactor added it and left it on' }]);
  });
  it('is left alone while the run is live, and an owner label added outside every run stays', async () => {
    const live = leak([row(1, { wipAt: T(20) })], { 'o/r#1': [{ startedAt: T(30) }] }, ['o/r#1']);
    expect(await live.s.sweep()).toEqual([]);
    const owner = leak([row(2, { wipAt: T(200) })], { 'o/r#2': [{ startedAt: T(30), endedAt: T(10) }] });
    expect(await owner.s.sweep()).toEqual([]);
    expect(owner.drops).toEqual([]);
  });
  it('removes the leak of an older ended run in the same way', async () => {
    const r = leak([row(3, { wipAt: T(5000) })], { 'o/r#3': [{ startedAt: T(5010), endedAt: T(4990) }] });
    expect(await r.s.sweep()).toEqual(['o/r#3']);
  });
});
