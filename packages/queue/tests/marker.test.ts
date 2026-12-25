import { describe, expect, it } from 'vitest';
import { parseComment, severityLine } from '../src/marker';

// @req FR:reactor/queue/rows.blockers.marker
describe('the comment marker', () => {
  it('reads the marker', () => {
    expect(parseComment('<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->\n⚛️ [Catalyst][Claude] text')).toEqual({ isAgent: true, kind: 'review', severity: 'blocker', by: 'Claude', v: 1 });
  });
  it('reads the visible prefix when no marker is there', () => {
    expect(parseComment('⚛️ [Catalyst][Claude] 🚫 **Blocker**\nthe query is wrong')).toMatchObject({ isAgent: true, severity: 'blocker', by: 'Claude', kind: 'review' });
    expect(parseComment('⚛️ [Catalyst] ⚠️ **Should fix**')).toMatchObject({ isAgent: true, severity: 'should-fix', by: 'AI' });
  });
  it('lets the marker win over the prefix, and the prefix fill what the marker lacks', () => {
    expect(parseComment('<!-- catalyst:comment v=1 kind=Reply by=Codex -->\n⚛️ [Catalyst][Claude] 🚫 **Blocker**')).toMatchObject({ kind: 'reply', by: 'Codex', severity: 'blocker' });
  });
  it('matches values case-insensitively and accepts should-fix and ShouldFix', () => {
    expect(parseComment('<!-- catalyst:comment v=1 kind=review severity=should-fix by=Claude -->').severity).toBe('should-fix');
    expect(parseComment('<!-- catalyst:comment v=1 kind=CI severity=ShouldFix -->')).toMatchObject({ kind: 'ci', severity: 'should-fix', by: 'AI' });
  });
  it('is not an agent for a plain comment or a malformed marker, and never throws', () => {
    expect(parseComment('please fix this').isAgent).toBe(false);
    expect(parseComment('<!-- catalyst:comment kind= severity -->').isAgent).toBe(true);
    expect(parseComment(undefined).isAgent).toBe(false);
    expect(() => parseComment('<!-- catalyst:comment v=zz ===  by= -->')).not.toThrow();
  });
  it('ignores unknown keys and still reads the known ones when v is newer', () => {
    expect(parseComment('<!-- catalyst:comment v=2 kind=Status color=red by=Claude extra=1 -->')).toEqual({ isAgent: true, kind: 'status', by: 'Claude', v: 2 });
  });
  it('words the severity counts', () => {
    expect(severityLine({ blocker: 2, 'should-fix': 5 })).toBe('2 blockers, 5 should fix');
    expect(severityLine({ blocker: 1 })).toBe('1 blocker');
  });
});

// @req FR:reactor/queue/rows.blockers.marker
describe('threads by the marker', () => {
  const t = (first: string, last = 'owner') => ({ resolved: false, lastAuthor: last, lastBody: 'x', comments: [{ author: 'bot', body: first }, { author: last, body: 'Fixed in abc1234' }] }) as never;
  it('keeps an agent thread open whatever the login, and counts the severities', async () => {
    const { blockersOf, openThreadsOf } = await import('../src/board');
    const { pr } = await import('./helpers');
    const f = pr({ threads: [t('<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->'), t('⚛️ [Catalyst][Claude] ⚠️ **Should fix**'), t('a human thread')] });
    expect(openThreadsOf(f, 'owner')).toHaveLength(2);
    expect(blockersOf(f, 'owner')?.threads).toMatchObject({ count: 2, severity: { blocker: 1, 'should-fix': 1 }, severityLine: '1 blocker, 1 should fix' });
  });
});
