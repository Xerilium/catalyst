import { describe, expect, it } from 'vitest';
import { groupKeyOf, leadsWithEmoji } from '../src/notify';

describe('notice rows', () => {
  // @req FR:reactor/board-page/notify.emoji
  it('knows a text that leads with an emoji, so the row draws no second icon', () => {
    expect(leadsWithEmoji('⚠️ FH 640: Status update failed.')).toBe(true);
    expect(leadsWithEmoji('❌ FH 1: Rebase failed.')).toBe(true);
    expect(leadsWithEmoji('No network. Reactor retries when it is back.')).toBe(false);
  });
  // @req FR:reactor/board-page/notify.group.title
  it('joins the host groups of two repos that share one title', () => {
    const a = { kind: 'warning' as const, text: '⚠️ FH 1: x', group: 'status.failed:o/a', groupTitle: 'Status update failed for FH PRs' };
    const b = { kind: 'warning' as const, text: '⚠️ FH 2: x', group: 'status.failed:o/b', groupTitle: 'Status update failed for FH PRs' };
    expect(groupKeyOf(a)).toBe(groupKeyOf(b));
    expect(groupKeyOf({ ...b, groupTitle: 'Other' })).not.toBe(groupKeyOf(a));
  });
});
