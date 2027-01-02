import { describe, it, expect } from 'vitest';
import { waitingRows } from '../src/ChatPanel';
import type { ActivityEvent } from '../src/chat';

const row = (key: string) => ({ id: `opt:${key}:snooze`, ts: '2026-01-01T00:00:00Z', kind: 'snooze', key }) as ActivityEvent;

describe('waitingRows', () => {
  /** @req FR:reactor/chat/read.activity.live */
  it('shows only the requests of the PR of the thread', () => {
    expect(waitingRows([row('o/a#1'), row('o/a#2')], [], 'o/a#2').map((r) => r.key)).toEqual(['o/a#2']);
  });
});
