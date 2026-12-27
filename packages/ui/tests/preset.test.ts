import { describe, it, expect } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { preBoxes, preRows } from '../src/focus/preset';

const row = (repo: string, number: number, ms?: string) => ({ repo, number, detail: ms ? { milestone: { name: ms } } : {} }) as unknown as QueueRow;

describe('preBoxes', () => {
  it('no-milestone box holds only the PRs of the current view', () => {
    const inView = [row('o/a', 1, 'v1'), row('o/a', 2)];
    const pool = [...inView, row('o/a', 3), row('o/a', 4, 'v2')];
    const boxes = preBoxes({ view: inView, pool, board: pool, pinned: [], viewIsPinned: false });
    const none = boxes.find((b) => b.kind === 'none');
    expect(none?.rows.map((r) => r.number)).toEqual([2]);
    expect(preRows(boxes, {}).map((r) => r.number).sort()).toEqual([1, 2]);
  });
});
