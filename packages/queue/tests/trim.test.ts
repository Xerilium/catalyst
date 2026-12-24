import { describe, expect, it } from 'vitest';
import { factsOf, trimFacts } from '../src/github';

const big = (tag: string) => `${tag} ${'x'.repeat(5000)}`;
const node = (extra: Record<string, unknown> = {}) => ({
  url: 'https://github.com/o/r/pull/1', number: 1, title: 'T', isDraft: false, createdAt: 'c', updatedAt: 'u', body: big('body'), headRefOid: 'sha', mergeable: 'MERGEABLE',
  repository: { nameWithOwner: 'o/r' }, author: { login: 'me' }, labels: { nodes: [] }, assignees: { nodes: [] }, reviewRequests: { nodes: [] },
  reviews: { nodes: [{ state: 'COMMENTED', body: big('🤖 [AI]'), author: { login: 'me' }, commit: { oid: 'sha' } }] },
  comments: { nodes: [{ body: big('c'), author: { login: 'a' } }] }, files: { nodes: [] },
  reviewThreads: { nodes: [
    { isResolved: true, comments: { nodes: [{ body: big('old'), url: 'u1', author: { login: 'a' } }] } },
    { isResolved: false, isOutdated: true, comments: { nodes: [{ body: big('stale'), url: 'u2', author: { login: 'a' } }] } },
    { isResolved: false, comments: { nodes: [{ body: big('open'), url: 'u3', author: { login: 'a' } }] } },
  ] },
  ...extra,
});

describe('saved facts size', () => {
  // @req FR:reactor/queue-feed/NFR:perf.facts
  it('caps the text no rule reads: reviews to 500, and threads that are resolved or outdated', () => {
    const f = factsOf(node());
    const [resolved, outdated, open] = f.threads!;
    expect(resolved!.lastBody.length).toBe(200);
    expect(resolved!.comments![0]!.body.length).toBe(200);
    expect(outdated!.comments![0]!.body.length).toBe(200);
    expect(f.reviews[0]!.body!.length).toBe(500);
    expect(f.reviews[0]!.body!.startsWith('🤖 [AI]')).toBe(true);
    // Authors, links, ids and the text of an open thread, a comment, and the PR body stay whole.
    expect(resolved!.comments![0]!.author).toBe('a');
    expect(resolved!.url).toBe('u1');
    expect(open!.lastBody.length).toBeGreaterThan(5000);
    expect(open!.comments![0]!.body.length).toBeGreaterThan(5000);
    expect(f.comments![0]!.body.length).toBeGreaterThan(5000);
    expect(f.body.length).toBeGreaterThan(5000);
  });

  // @req FR:reactor/queue-feed/NFR:perf.facts
  it('cuts facts saved by an older run the same way', () => {
    const old = factsOf(node());
    const fat = { ...old, reviews: [{ ...old.reviews[0]!, body: big('r') }], threads: old.threads!.map((t) => ({ ...t, lastBody: big('l'), comments: [{ author: 'a', body: big('l') }] })) };
    const t = trimFacts(fat);
    expect(t.reviews[0]!.body!.length).toBe(500);
    expect(t.threads!.map((x) => x.lastBody.length)).toEqual([200, 200, fat.threads![2]!.lastBody.length]);
  });
});
