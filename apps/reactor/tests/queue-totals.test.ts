import { describe, expect, it } from 'vitest';
import { queueTotals } from '../src/host/driver/totals';
import type { QueueItem } from '../src/host/driver/types';

const item = (n: number, sub: NonNullable<QueueItem['sub']>, state: QueueItem['state']): QueueItem => ({ key: `o/r#${n}`, kind: 'sweep', source: 'worklist', state, sub });

describe('the totals of the queue', () => {
  // @req FR:reactor/sweep-driver/queue.totals.idle
  it('counts no idle Autopilot PR as pending: 21 idle, 1 next, 0 running is 1 pending', () => {
    const items = [...Array.from({ length: 21 }, (_, i) => ({ ...item(40 + i, 'auto-attention', 'waiting'), idle: true })), item(1, 'next', 'waiting')];
    expect(queueTotals(items)).toEqual({ inProgress: 0, pending: 1, watching: 21, total: 1 });
  });
  // @req FR:reactor/sweep-driver/queue.totals
  it('counts 3 running, 7 queued and 20 Autopilot as 30 in all, 3 in progress, and 27 pending', () => {
    const items = [
      item(1, 'running', 'running'), item(2, 'running', 'running'), item(3, 'checking', 'running'),
      ...Array.from({ length: 7 }, (_, i) => item(10 + i, 'queued', 'waiting')),
      ...Array.from({ length: 20 }, (_, i) => item(30 + i, 'next', 'waiting')),
      { key: 'o/r#99', kind: 'sweep', source: 'board', state: 'waiting' } as QueueItem,
    ];
    expect(queueTotals(items)).toEqual({ inProgress: 3, pending: 27, watching: 0, total: 30 });
  });
});
