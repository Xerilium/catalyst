import { describe, expect, it } from 'vitest';
import { NoticeLog, RESOLVED_MAX, RESOLVED_MS } from '../src/host/driver/resolved';
import type { Notice } from '../src/host/driver/types';

const note = (id: string): Notice => ({ id, at: '2026-12-17T10:00:00.000Z', kind: 'warning', text: `Notice ${id}`, action: { label: 'Fix', path: '/api/x' } });

describe('NoticeLog', () => {
  // @req FR:reactor/sweep-driver/block.resolve
  it('turns a notice that left into a resolved one with the time and the outcome, and drops its action', () => {
    let now = 0;
    const log = new NoticeLog(() => now);
    log.observe([{ notice: note('a'), outcome: 'Fixed' }]);
    expect(log.resolved()).toEqual([]);
    now = 1000;
    log.observe([]);
    expect(log.resolved()).toEqual([{ id: 'a', at: '2026-12-17T10:00:00.000Z', kind: 'warning', text: 'Notice a', resolved: { at: new Date(1000).toISOString(), outcome: 'Fixed' } }]);
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('takes the outcome the owner named over the default, once', () => {
    const log = new NoticeLog(() => 0);
    log.observe([{ notice: note('a'), outcome: 'Fixed' }]);
    log.hint('a', 'Switched to Local');
    log.observe([]);
    expect(log.resolved()[0]!.resolved!.outcome).toBe('Switched to Local');
    log.observe([{ notice: note('a'), outcome: 'Fixed' }]);
    log.observe([]);
    expect(log.resolved()[0]!.resolved!.outcome).toBe('Fixed');
  });
  // @req FR:reactor/sweep-driver/block.resolve
  it('opens a resolved notice again when its cause comes back', () => {
    const log = new NoticeLog(() => 0);
    log.observe([{ notice: note('a'), outcome: 'Fixed' }]);
    log.observe([]);
    log.observe([{ notice: note('a'), outcome: 'Fixed' }]);
    expect(log.resolved()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/block.resolve.keep
  it('keeps a resolved notice for an hour, and at most the last 20', () => {
    let now = 0;
    const log = new NoticeLog(() => now);
    const ids = Array.from({ length: RESOLVED_MAX + 2 }, (_, i) => `n${i}`);
    log.observe(ids.map((id) => ({ notice: note(id), outcome: 'Fixed' })));
    log.observe([]);
    expect(log.resolved().map((n) => n.id)).toEqual(ids.slice(2));
    now = RESOLVED_MS + 1;
    log.observe([]);
    expect(log.resolved()).toEqual([]);
  });
});
