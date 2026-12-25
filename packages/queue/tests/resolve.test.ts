import { describe, expect, it } from 'vitest';
import { answeredThreads } from '../src/resolve';

const MARK = '<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->';
const th = (o: Record<string, unknown>) => ({ nodeId: 'PRRT_1', resolved: false, lastAuthor: 'owner', lastBody: '', comments: [{ author: 'owner', body: MARK }, { author: 'owner', body: 'Fixed in abc1234' }], ...o }) as never;

// @req FR:reactor/sweep-driver/resolve.threads
describe('which threads an agent has answered', () => {
  it('takes a thread the agent started and answered with a commit', () => {
    expect(answeredThreads({ threads: [th({})] }, 'owner')).toMatchObject([{ nodeId: 'PRRT_1', sha: 'abc1234' }]);
  });
  it('takes an outdated thread with a Reply marker and no commit', () => {
    const t = th({ outdated: true, comments: [{ author: 'owner', body: MARK }, { author: 'bot', body: '<!-- catalyst:comment v=1 kind=Reply by=Claude -->\nDone.' }] });
    expect(answeredThreads({ threads: [t] }, 'owner')).toHaveLength(1);
  });
  it('leaves a thread that is not outdated and names no commit', () => {
    const t = th({ comments: [{ author: 'owner', body: MARK }, { author: 'bot', body: '<!-- catalyst:comment v=1 kind=Reply by=Claude -->\nDone.' }] });
    expect(answeredThreads({ threads: [t] }, 'owner')).toEqual([]);
  });
  it('never takes a thread another person started or joined, or a resolved one, or one with no answer', () => {
    expect(answeredThreads({ threads: [th({ comments: [{ author: 'roland', body: 'please fix' }, { author: 'owner', body: 'Fixed in abc1234' }] })] }, 'owner')).toEqual([]);
    expect(answeredThreads({ threads: [th({ comments: [{ author: 'owner', body: MARK }, { author: 'roland', body: 'no' }, { author: 'owner', body: 'Fixed in abc1234' }] })] }, 'owner')).toEqual([]);
    expect(answeredThreads({ threads: [th({ resolved: true })] }, 'owner')).toEqual([]);
    expect(answeredThreads({ threads: [th({ comments: [{ author: 'owner', body: MARK }] })] }, 'owner')).toEqual([]);
  });
});
