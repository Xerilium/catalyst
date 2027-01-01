import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXT_MARKER, EMPTY_CONTEXT, createContextStore, mergeReport, parseContext, partsOf, readReport, renderContext } from '../src/host/driver/context';

const REPORT = ['Fixed the flaky test and pushed.', '', '## Decisions', '- Keep the retry at 3', '', '## Open threads', '- Ask about the API name', '', '## Suggested tasks', '- Add a test for Windows paths', '- Update the docs'].join('\n');

/** A fake GitHub comment list and a fake cache folder. */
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
  return { store, files, gh, cache: join('/ctx', 'o', 'r', '5.md') };
};

describe('PR context', () => {
  // @req FR:reactor/sweep-driver/context.comment
  it('writes one marked comment that starts with the Catalyst Reactor prefix, and reads it back', () => {
    const c = { decisions: ['a'], threads: ['b'], lastReport: 'did it', followups: ['c', 'd'], sessionId: 'abc-12345678' };
    const body = renderContext(c);
    expect(body.startsWith(`${CONTEXT_MARKER}\n⚛️ [Catalyst][Reactor]`)).toBe(true);
    for (const h of ['### Decisions', '### Open threads', '### Suggested tasks']) expect(body).toContain(h);
    // The report and the session are for Reactor only. @req FR:reactor/sweep-driver/context.comment.data
    expect(body.replace(/<!--.*-->/g, '')).not.toMatch(/did it|abc-12345678|Last report|Session/);
    expect(parseContext(body)).toEqual(c);
    expect(parseContext(renderContext(EMPTY_CONTEXT))).toEqual(EMPTY_CONTEXT);
  });
  // @req FR:reactor/sweep-driver/context.comment.empty
  it('prints no empty section, adds no comment with nothing to say, and reads an old comment', async () => {
    expect(renderContext(EMPTY_CONTEXT)).not.toMatch(/###|None/);
    const x = rig();
    await x.store.save('o/r#5', { report: 'All good.\nREACTOR-VERDICT: approve', sessionId: 'sess-1234567' });
    expect(x.gh.puts).toHaveLength(0);
    expect((await x.store.load('o/r#5'))!.lastReport).toBe('All good.');
    expect(parseContext(`${CONTEXT_MARKER}\n### Last report\nold text\n\n### Session\n\`sess-1234567\``)).toMatchObject({ lastReport: 'old text', sessionId: 'sess-1234567' });
    expect(parseContext(renderContext({ ...EMPTY_CONTEXT, lastReport: 'a --> <b>' })).lastReport).toBe('a --> <b>');
  });
  /** @req FR:reactor/sweep-driver/context.write.once */
  it('adds one comment when two writes of a PR start together', async () => {
    const gh = { adds: 0, body: undefined as string | undefined };
    const tick = () => new Promise((r) => setTimeout(r, 1));
    const store = createContextStore({
      writer: async () => ({
        findComment: async () => { await tick(); return gh.body === undefined ? undefined : { id: 1, body: gh.body }; },
        putComment: async (_r: string, _n: number, _m: string, body: string) => { const had = gh.body; await tick(); if (had === undefined) gh.adds += 1; gh.body = body; },
      }) as never,
      dir: () => '/ctx', read: () => undefined, write: () => undefined, remove: () => undefined,
    });
    await Promise.all([store.save('o/r#5', { report: REPORT }), store.save('o/r#5', { report: REPORT })]);
    expect(gh.adds).toBe(1);
  });
  /** @req FR:reactor/sweep-driver/context.comment.mine */
  it('posts nothing on a PR of another author, and keeps the context locally', async () => {
    const puts: string[] = [];
    const files = new Map<string, string>();
    const store = createContextStore({
      writer: async () => ({ findComment: async () => undefined, putComment: async (_r: string, _n: number, _m: string, b: string) => { puts.push(b); } }) as never,
      mine: () => false, dir: () => '/ctx', read: (f) => files.get(f), write: (f, t) => { files.set(f, t); }, remove: () => undefined,
    });
    await store.save('o/r#5', { report: REPORT });
    expect(puts).toHaveLength(0);
    expect((await store.load('o/r#5'))!.followups).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/context.comment.prefix
  it('reads a comment that an older build wrote with the AI prefix, open or closed, and writes the new prefix when it edits it', () => {
    const old = `${CONTEXT_MARKER}\n🤖 [AI] Reactor context for this PR. Closed: the PR is merged or closed.\n\n### Decisions\n- a\n`;
    expect(parseContext(old).closed).toBe(true);
    expect(parseContext(`${CONTEXT_MARKER}\n🤖 [AI] Reactor context for this PR. Reactor edits this comment after each run.\n\n### Decisions\n- a\n`).closed).toBeUndefined();
    expect(renderContext({ ...EMPTY_CONTEXT, closed: true })).toContain('⚛️ [Catalyst][Reactor] Reactor context for this PR. Closed');
    expect(parseContext(renderContext({ ...EMPTY_CONTEXT, closed: true })).closed).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.followups
  it('reads the lists of a final report, and leaves out a list it does not name', () => {
    expect(readReport(REPORT)).toEqual({ decisions: ['Keep the retry at 3'], threads: ['Ask about the API name'], followups: ['Add a test for Windows paths', 'Update the docs'] });
    expect(readReport('**Next steps:**\n1. Ship it')).toEqual({ followups: ['Ship it'] });
    expect(readReport('All done.')).toEqual({});
  });
  // @req FR:reactor/sweep-driver/context.write
  it('adds new decisions, replaces the lists a report names, and keeps the session id', () => {
    const old = { decisions: ['Old'], threads: ['T'], lastReport: 'x', followups: ['F'], sessionId: 'sess-1234567' };
    expect(mergeReport(old, 'Done.\nreactor-run:r1')).toEqual({ ...old, lastReport: 'Done.' });
    const m = mergeReport(old, REPORT, 'sess-7654321');
    expect(m.decisions).toEqual(['Old', 'Keep the retry at 3']);
    expect(m.followups).toEqual(['Add a test for Windows paths', 'Update the docs']);
    expect(m.sessionId).toBe('sess-7654321');
  });
  /**
   * @req FR:reactor/sweep-driver/context.write
   * @req FR:reactor/sweep-driver/context.cache
   */
  it('saves to the comment and the cache, and loads from the cache first, else the comment', async () => {
    const x = rig();
    expect(await x.store.load('o/r#5')).toBeUndefined();
    await x.store.save('o/r#5', { report: REPORT, sessionId: 'sess-1234567' });
    expect(x.gh.puts).toHaveLength(1);
    expect(x.files.get(x.cache)).toBe(x.gh.body);
    x.gh.body = renderContext({ ...EMPTY_CONTEXT, lastReport: 'from GitHub' });
    expect((await x.store.load('o/r#5'))!.followups).toHaveLength(2);
    x.files.clear();
    expect((await x.store.load('o/r#5'))!.lastReport).toBe('from GitHub');
    expect(x.files.has(x.cache)).toBe(true);
  });
  // @req FR:reactor/sweep-driver/context.write.visible
  it('leaves the comment alone when only the hidden report and session would change', async () => {
    const x = rig();
    await x.store.save('o/r#5', { report: REPORT, sessionId: 'sess-1234567' });
    await x.store.save('o/r#5', { report: `Reworded result.\n\n${REPORT}`, sessionId: 'sess-7654321' });
    expect(x.gh.puts).toHaveLength(1);
    // The cache keeps the newest report for the next run.
    expect((await x.store.load('o/r#5'))!.sessionId).toBe('sess-7654321');
    await x.store.save('o/r#5', { report: 'Done.\n\n## Decisions\n- A new one' });
    expect(x.gh.puts).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/cloud.track
  it('keeps the run line of a cloud run last when it writes the comment again', async () => {
    const x = rig(`${renderContext(EMPTY_CONTEXT)}\n\nreactor-run:r9`);
    await x.store.save('o/r#5', { report: 'Done.\nreactor-run:r9' });
    expect(x.gh.body!.trimEnd().endsWith('reactor-run:r9')).toBe(true);
    expect(parseContext(x.gh.body!).lastReport).toBe('Done.');
    expect(parseContext(x.gh.body!).sessionId).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/context.clean
  it('deletes the cache and marks the comment closed, once', async () => {
    const x = rig(renderContext({ ...EMPTY_CONTEXT, lastReport: 'r' }));
    x.files.set(x.cache, 'cached');
    expect(await x.store.close('o/r#5')).toBe(true);
    expect(x.files.has(x.cache)).toBe(false);
    expect(parseContext(x.gh.body!).closed).toBe(true);
    expect(await x.store.load('o/r#5')).toBeUndefined();
    expect(await x.store.close('o/r#5')).toBe(false);
    expect(x.gh.puts).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('refuses a key that walks out of the cache folder', () => {
    expect(partsOf('o/r#5')).toEqual({ owner: 'o', repo: 'r', n: 5 });
    expect(partsOf('o/..#5')).toBeUndefined();
  });
});
