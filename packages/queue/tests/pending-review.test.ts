import { describe, expect, it } from 'vitest';
import { factsOf } from '../src/github';

const comment = (state: string, login: string) => ({ body: 'x', url: `u-${state}-${login}`, state, author: { __typename: 'User', login } });
const node = (threads: unknown[]) => ({ url: 'u', number: 1, title: 't', repository: { nameWithOwner: 'o/r' }, author: { login: 'a' }, createdAt: '', updatedAt: '', reviewThreads: { nodes: threads } });
const thread = (...comments: unknown[]) => ({ id: 'T', isResolved: false, head: { nodes: comments.slice(0, 1) }, comments: { nodes: comments } });

describe('comments of a review not yet submitted', () => {
  // @req FR:reactor/queue/rows.blockers.unsubmitted
  it('makes no thread of a thread that holds only such comments', () => {
    expect(factsOf(node([thread(comment('PENDING', 'me'))])).threads).toEqual([]);
  });

  // @req FR:reactor/queue/rows.blockers.unsubmitted
  it('leaves the submitted comments of a thread, so the last word is the submitted one', () => {
    const t = factsOf(node([thread(comment('SUBMITTED', 'a'), comment('PENDING', 'me'))])).threads![0]!;
    expect([t.lastAuthor, t.comments!.length]).toEqual(['a', 1]);
  });
});
