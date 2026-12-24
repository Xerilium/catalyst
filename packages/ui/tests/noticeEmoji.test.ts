import { describe, expect, it } from 'vitest';
import { groupKeyOf, plainText } from '../src/notify';

describe('notice rows', () => {
  // @req FR:reactor/board-page/notify.pr.prefix
  it('drops a leading emoji from an older host, so the icon is the only mark', () => {
    expect(plainText('⚠️ FH 640: Status update failed.')).toBe('FH 640: Status update failed.');
    expect(plainText('❌ FH 1: Rebase failed.')).toBe('FH 1: Rebase failed.');
    expect(plainText('No network. Reactor tries again when it is back.')).toBe('No network. Reactor tries again when it is back.');
  });
  // @req FR:reactor/board-page/notify.group.title
  it('joins the host groups of two repos that share one title', () => {
    const a = { kind: 'warning' as const, text: 'FH 1: x', group: 'status.failed:o/a', groupTitle: 'Status update failed for FH PRs' };
    const b = { kind: 'warning' as const, text: 'FH 2: x', group: 'status.failed:o/b', groupTitle: 'Status update failed for FH PRs' };
    expect(groupKeyOf(a)).toBe(groupKeyOf(b));
    expect(groupKeyOf({ ...b, groupTitle: 'Other' })).not.toBe(groupKeyOf(a));
  });
});
