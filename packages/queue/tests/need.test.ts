import { describe, expect, it } from 'vitest';
import { isAutopilotRow, placeOf, type PlaceFacts } from '../src/need';
import { GROUP_ORDER } from '../src/schema';
import { buildQueue } from '../src/queue';
import { ctx, pr } from './helpers';

const AP = 'Status: 🤖 Autopilot';

// @req FR:reactor/queue/groups.sweep
describe('an open Autopilot PR is never idle', () => {
  it('resolves every combination of facts to work, a gate, a decision, or merge-ready', () => {
    const bool = [false, true];
    for (const work of bool) for (const settled of bool) for (const approved of bool) for (const gate of [undefined, 'a running check']) {
      const f: PlaceFacts = { work, settled, merge: approved, ...(gate ? { gate } : {}) };
      const p = placeOf(f);
      expect(['queued', 'waiting', 'decision', 'merge'], JSON.stringify(f)).toContain(p.place);
      if (p.place === 'waiting') expect(p.gate).toBeTruthy();
      if (p.place === 'decision') expect(p.cause).toBeTruthy();
    }
  });
  it('queues work, waits on a gate, merges an approved settled PR, and sends a settled PR with no gate to the owner', () => {
    expect(placeOf({ work: true, gate: 'a running check' }).place).toBe('queued');
    expect(placeOf({ work: false, gate: 'a running check' })).toMatchObject({ place: 'waiting', gate: 'a running check' });
    expect(placeOf({ work: false, settled: true, merge: true }).place).toBe('decision');
    expect(placeOf({ work: false, settled: true }).place).toBe('decision');
    expect(placeOf({ work: false }).place).toBe('queued');
  });
  it('puts no open Autopilot PR of the board in a group that is not one of the four, over mixed facts', () => {
    const t = (n: number, o: Record<string, unknown>) => ({ author: 'owner', number: n, labels: [AP], ...o });
    const threads = Array.from({ length: 40 }, () => ({ resolved: false, lastAuthor: 'owner', lastBody: 'x', comments: [{ author: 'owner', body: 'x', url: 'u' }] }));
    const facts = [
      pr(t(36, { threads }) as never),
      pr(t(37, { checks: [{ name: 'x', state: 'pending', startedAt: '2026-11-12T11:50:00Z' }] }) as never),
      pr(t(38, { labels: [AP, 'Needs: Attention'] }) as never),
      pr(t(39, {}) as never),
    ];
    const list = buildQueue(facts, ctx());
    for (const r of list.rows) {
      expect(r.group).not.toBe('sweep');
      expect(['pending', 'waiting-gate', 'waiting-review', 'decision']).toContain(r.group);
      expect(r.detail?.autopilot).toBe(true);
    }
    const g = (n: number) => list.rows.find((r) => r.number === n)!;
    // The shape of allyte-api#36: 40 open threads that only the owner wrote.
    expect(g(36).group).toBe('pending');
    expect(g(36).detail?.blockers?.threads?.count).toBe(40);
    expect(g(37)).toMatchObject({ group: 'waiting-gate', detail: { gate: 'a running check' } });
    expect(g(38).group).toBe('pending');
  });
  it('never lists the Autopilot group, and reads it only from an older list', () => {
    expect((GROUP_ORDER as readonly string[]).includes('sweep')).toBe(false);
    expect(isAutopilotRow({ group: 'sweep' } as never)).toBe(true);
  });
});
