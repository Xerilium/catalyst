import { describe, expect, it } from 'vitest';
import { EMPTY_CONTEXT, FOLLOWUP_LINE, createContextStore, mergeReport, parseContext } from '../src/host/driver/context';

const rig = (comment?: string) => {
  const files = new Map<string, string>();
  const gh = { body: comment, puts: [] as string[] };
  const store = createContextStore({
    writer: async () => ({
      findComment: async () => (gh.body === undefined ? undefined : { id: 1, body: gh.body }),
      putComment: async (_r: string, _n: number, _m: string, body: string) => { gh.body = body; gh.puts.push(body); },
    }) as never,
    dir: () => '/ctx', read: (f) => files.get(f), write: (f, t) => { files.set(f, t); }, remove: (f) => { files.delete(f); },
  });
  return { store, gh };
};

describe('the Suggested tasks section of the PR context', () => {
  const ours = `${FOLLOWUP_LINE}Waiting] acme/web (pr): Fix the cache`;
  /** @req FR:reactor/followups/report.context @req FR:reactor/followups/start.link */
  it('writes the suggested task lines and keeps the lines of the agent', async () => {
    const r = rig();
    await r.store.save('o/r#5', { report: '## Suggested tasks\n- Ask the team' });
    await r.store.setFollowups!('o/r#5', [ours]);
    expect(parseContext(r.gh.body!).followups).toEqual(['Ask the team', ours]);
    await r.store.setFollowups!('o/r#5', [`${FOLLOWUP_LINE}Done] acme/web (pr): Fix the cache https://github.com/acme/web/pull/9`]);
    expect(parseContext(r.gh.body!).followups).toEqual(['Ask the team', `${FOLLOWUP_LINE}Done] acme/web (pr): Fix the cache https://github.com/acme/web/pull/9`]);
  });
  it('makes a context for a PR that has none, and leaves a closed one alone', async () => {
    const r = rig();
    await r.store.setFollowups!('o/r#6', [ours]);
    expect(parseContext(r.gh.body!).followups).toEqual([ours]);
    await r.store.close('o/r#6');
    const before = r.gh.body;
    await r.store.setFollowups!('o/r#6', ['[Suggested task Done] x']);
    expect(r.gh.body).toBe(before);
  });
  /** @req FR:reactor/followups/report.context */
  it('keeps the lines Reactor wrote when a later report names its own suggested tasks', () => {
    const next = mergeReport({ ...EMPTY_CONTEXT, followups: [ours, 'old item'] }, '## Suggested tasks\n- New item');
    expect(next.followups).toEqual([ours, 'New item']);
  });
  /** @req FR:reactor/followups/report.context */
  it('still reads the old name of the section and of the lines that Reactor wrote', () => {
    const legacy = '[Follow-up Waiting] acme/web (pr): Fix the cache';
    expect(parseContext('### Decisions\n- a\n\n### Follow-ups\n- ' + legacy).followups).toEqual([legacy]);
    expect(mergeReport({ ...EMPTY_CONTEXT, followups: [legacy, 'old item'] }, '## Follow-ups\n- New item').followups).toEqual([legacy, 'New item']);
  });
  /** @req FR:reactor/followups/report.context */
  it('writes the new name of the section', () => {
    const next = mergeReport(EMPTY_CONTEXT, '## Suggested tasks\n- One');
    expect(next.followups).toEqual(['One']);
  });
});
