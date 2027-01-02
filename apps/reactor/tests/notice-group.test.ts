import { describe, expect, it } from 'vitest';
import { groupOfNotice } from '../src/host/driver/notice-group';
import type { Notice } from '../src/host/driver/types';

const n = (id: string, o: Partial<Notice> = {}): Notice => ({ id, at: '2026-12-19T10:00:00Z', kind: 'error', text: 'x', ...o });
const names = 'o/hub=Hub';

describe('notice group', () => {
  /** @req FR:reactor/sweep-driver/notice.group */
  it('gives each notice source a stable code and the repo, with no PR number, and a title', () => {
    const g = (id: string, o: Partial<Notice> = {}, key?: string) => groupOfNotice(n(id, o), { key, names });
    expect(g('breaker')).toEqual({ group: 'runs.on-hold', groupTitle: 'Auto-sweep is waiting' });
    expect(g('check')).toEqual({ group: 'runs.check-failed', groupTitle: 'AI actions are off' });
    expect(g('signin')).toEqual({ group: 'ai.signin', groupTitle: 'Not signed in' });
    expect(g('verify:ai')).toEqual({ group: 'ai.test-failed', groupTitle: 'The AI test failed' });
    expect(g('setup:o/hub')).toEqual({ group: 'cloud.setup:o/hub', groupTitle: 'Cloud setup needed for Hub' });
    expect(g('local:run1', {}, 'o/hub#7')).toEqual({ group: 'cloud.stopped:o/hub', groupTitle: 'Cloud runs stopped for Hub PRs' });
    expect(g('stray:o/hub#7', {}, 'o/hub#7')).toEqual({ group: 'cloud.no-result:o/hub', groupTitle: 'Cloud sessions left no result for Hub PRs' });
  });
  /** @req FR:reactor/sweep-driver/notice.group */
  it('names the cause of a status update that failed, and the same cause of two PRs shares a group', () => {
    const a = groupOfNotice(n('status:o/hub#1', { kind: 'warning', fix: 'The install of the packages failed.' }), { key: 'o/hub#1', names });
    const b = groupOfNotice(n('status:o/hub#2', { kind: 'warning', fix: 'The install of the packages failed.' }), { key: 'o/hub#2', names });
    expect(a).toEqual({ group: 'status.install-failed:o/hub', groupTitle: 'Status update failed for Hub PRs' });
    expect(b).toEqual(a);
    expect(groupOfNotice(n('status:o/hub#1', { kind: 'warning' }), { key: 'o/hub#1', names }).group).toBe('status.failed:o/hub');
  });
  /** @req FR:reactor/sweep-driver/notice.group */
  it('groups a Catalyst notice by its cause and repo', () => {
    const c = (text: string) => groupOfNotice(n('catalyst:o/hub#3', { text }), { key: 'o/hub#3', names }).group;
    expect(c('Hub needs Catalyst 0.4.2 or later to read Hub 3. Upgrade Catalyst.')).toBe('catalyst.old:o/hub');
    expect(c('Catalyst could not build itself in Hub. Reactor did not run.')).toBe('catalyst.build:o/hub');
    expect(c('Upgrade Catalyst in Hub so Reactor can update PRs.')).toBe('catalyst.old:o/hub');
    expect(c('Update the branch of Hub 3 to get a newer Catalyst.')).toBe('catalyst.old:o/hub');
    expect(c('Hub has no Catalyst.')).toBe('catalyst.missing:o/hub');
  });
  /** @req FR:reactor/sweep-driver/notice.group */
  it('answers a code with no repo when the source names none, and keeps an unknown id usable', () => {
    expect(groupOfNotice(n('other:thing'), { names }).group).toBe('notice.other');
  });
});
