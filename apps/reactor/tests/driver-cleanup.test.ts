import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PrAction, PrSavedComment, QueueList, QueueRow, SavedActions } from '@xerilium/catalyst-queue/schema';
import { createDispatcher } from '../src/host/dispatch';
import { createCleaner, GRACE_MS } from '../src/host/driver/cleanup';
import { createDriver } from '../src/host/driver/driver';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Run } from '../src/host/driver/types';

const T0 = Date.UTC(2026, 11, 17, 10);
const iso = (ms: number) => new Date(ms).toISOString();
const row = (n: number, over: Partial<QueueRow> = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group: 'review', ...over });
const board = (rows: QueueRow[], at = T0 + 10 * 60_000, over: Partial<QueueList> = {}): QueueList => ({ v: 1, at: iso(at), user: 'me', rows, stalled: 0, hidden: 0, repos: [{ repo: 'o/r', collection: 'C' }], ...over });

/** Saved actions in memory, as the host keeps them. */
function saved(actions: PrAction[] = [], comments: PrSavedComment[] = []) {
  const s: SavedActions = { actions, comments };
  return {
    s,
    get: () => s,
    clearAction: (key: string) => { s.actions = s.actions.filter((a) => a.key !== key); },
    clearComment: (key: string) => { s.comments = s.comments.filter((c) => c.key !== key); },
  };
}

function rig(o: { actions?: PrAction[]; comments?: PrSavedComment[]; list?: QueueList; runs?: Run[]; state?: Record<string, 'open' | 'merged' | 'closed'>; now?: number; contexts?: { keys(): string[]; close(key: string): Promise<boolean> }; held?: (key: string) => boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-clean-'));
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(T0) });
  const a = saved(o.actions, o.comments);
  const reads: string[] = [];
  let now = o.now ?? T0 + 20 * 60_000;
  const c = createCleaner({
    actions: a, dispatcher, runs: () => o.runs ?? [], board: () => o.list, now: () => now,
    prState: async (key) => { reads.push(key); return o.state?.[key]; },
    ...(o.contexts ? { contexts: o.contexts } : {}),
    ...(o.held ? { held: o.held } : {}),
  });
  return { c, a, dispatcher, reads, dir, at: (ms: number) => { now = ms; } };
}
const review = (n: number, at = T0): PrAction => ({ key: `o/r#${n}`, kind: 'review', at: iso(at) });
const run = (key: string, kind: Run['kind'], status: Run['status'], endedAt?: number): Run => ({ id: `${key}-${kind}`, key, kind, backend: 'cli', startedAt: iso(T0), status, servers: 0, attempt: 1, ...(endedAt ? { endedAt: iso(endedAt) } : {}) });

describe('stale queue cleanup', () => {
  /** @req FR:reactor/sweep-driver/clean.merged */
  it('removes a request and a comment whose PR left the board, once a read confirms it merged or closed', async () => {
    const r = rig({ actions: [review(1), review(2)], comments: [{ key: 'o/r#3', text: 'fix it', at: iso(T0) }], list: board([]), state: { 'o/r#1': 'merged', 'o/r#2': 'closed', 'o/r#3': 'merged' } });
    const out = await r.c.sweep();
    expect(out.map((x) => [x.key, x.kind, x.reason])).toEqual([
      ['o/r#1', 'review', 'Cleaned up: PR merged'],
      ['o/r#2', 'review', 'Cleaned up: PR closed'],
      ['o/r#3', 'comment', 'Cleaned up: PR merged'],
    ]);
    expect(r.a.s).toEqual({ actions: [], comments: [] });
  });
  /**
   * @req FR:reactor/sweep-driver/clean.merged
   * @req FR:reactor/sweep-driver/clean.keep
   */
  it('keeps a request whose PR is still open, off the board, or in a repo the board did not read, and asks GitHub once', async () => {
    const r = rig({ actions: [review(1), review(2), { key: 'x/y#9', kind: 'sweep', at: iso(T0) }], list: board([row(2)]), state: { 'o/r#1': 'open' } });
    expect(await r.c.sweep()).toEqual([]);
    await r.c.sweep();
    expect(r.reads).toEqual(['o/r#1']);
    expect(r.a.s.actions).toHaveLength(3);
  });
  /** @req FR:reactor/sweep-driver/clean.done */
  it('removes a request once a run of the same PR and kind ended well after it was queued', async () => {
    const r = rig({ actions: [review(1), { key: 'o/r#2', kind: 'sweep', at: iso(T0) }, review(3)], list: board([row(1), row(2), row(3)]), runs: [run('o/r#1', 'review', 'done', T0 + 60_000), run('o/r#2', 'sweep', 'done', T0 - 60_000), run('o/r#3', 'review', 'failed', T0 + 60_000)] });
    expect((await r.c.sweep()).map((x) => [x.key, x.reason])).toEqual([['o/r#1', 'Cleaned up: Already reviewed']]);
    expect(r.a.s.actions.map((a) => a.key)).toEqual(['o/r#2', 'o/r#3']);
  });
  /** @req FR:reactor/sweep-driver/clean.failed */
  it('removes a saved AI action whose request failed or was cancelled and that nothing queues again, so the row stops saying it is pending', async () => {
    const r = rig({ actions: [review(1), { key: 'o/r#2', kind: 'sweep', at: iso(T0) }, review(3), review(4)], list: board([row(1), row(2), row(3), row(4)]) });
    const ask = (n: number, kind: 'review' | 'sweep', end: 'failed' | 'cancelled' | 'done' | 'open') => {
      const q = r.dispatcher.dispatch({ key: `o/r#${n}`, kind, repoClass: 'other' });
      if (end !== 'open') { r.dispatcher.claim(q.id); r.dispatcher.finish(q.id, end); }
    };
    ask(1, 'review', 'failed');
    ask(2, 'sweep', 'cancelled');
    ask(3, 'review', 'open');
    expect((await r.c.sweep()).map((x) => [x.key, x.kind, x.reason])).toEqual([
      ['o/r#1', 'review', 'Cleaned up: The request failed'],
      ['o/r#2', 'sweep', 'Cleaned up: The request was cancelled'],
    ]);
    expect(r.a.s.actions.map((a) => a.key)).toEqual(['o/r#3', 'o/r#4']);
  });
  /** @req FR:reactor/sweep-driver/clean.held */
  it('keeps the saved action of a PR with an open decision, such as a failed pre-flight, and removes the others', async () => {
    const r = rig({ actions: [{ key: 'o/r#1', kind: 'sweep', at: iso(T0) }, { key: 'o/r#2', kind: 'sweep', at: iso(T0) }], list: board([row(1), row(2)]), held: (k) => k === 'o/r#1' });
    for (const n of [1, 2]) { const q = r.dispatcher.dispatch({ key: `o/r#${n}`, kind: 'sweep', repoClass: 'catalyst' }); r.dispatcher.claim(q.id); r.dispatcher.finish(q.id, 'cancelled'); }
    expect((await r.c.sweep()).map((x) => x.key)).toEqual(['o/r#2']);
    expect(r.a.s.actions.map((a) => a.key)).toEqual(['o/r#1']);
  });
  /** @req FR:reactor/sweep-driver/clean.busy */
  it('removes a request while an agent session works on its PR, but never a comment', async () => {
    const r = rig({
      actions: [review(1), review(2)], comments: [{ key: 'o/r#1', text: 'note', at: iso(T0) }],
      list: board([row(1), row(2, { detail: { subject: 's', agent: 'session-7' } })]),
      runs: [run('o/r#1', 'sweep', 'running')],
    });
    expect((await r.c.sweep()).map((x) => [x.key, x.kind, x.reason])).toEqual([
      ['o/r#1', 'review', 'Cleaned up: An AI session is already working on it'],
      ['o/r#2', 'review', 'Cleaned up: An AI session is already working on it'],
    ]);
    expect(r.a.s.comments).toHaveLength(1);
  });
  /** @req FR:reactor/sweep-driver/clean.keep */
  it('never removes a request under 2 minutes old, one whose own run goes, or one the board read is older than', async () => {
    const fresh = rig({ actions: [review(1, T0 + 20 * 60_000 - 1000)], list: board([], T0 + 30 * 60_000), state: { 'o/r#1': 'merged' } });
    expect(await fresh.c.sweep()).toEqual([]);
    expect(GRACE_MS).toBe(120_000);
    const own = rig({ actions: [review(1)], list: board([]), state: { 'o/r#1': 'merged' } });
    own.dispatcher.dispatch({ key: 'o/r#1', kind: 'review', repoClass: 'catalyst' });
    own.dispatcher.claim(own.dispatcher.list()[0]!.id);
    expect(await own.c.sweep()).toEqual([]);
    const old = rig({ actions: [review(1, T0 + 15 * 60_000)], list: board([], T0 + 10 * 60_000), state: { 'o/r#1': 'merged' } });
    expect(await old.c.sweep()).toEqual([]);
    expect(old.reads).toEqual([]);
  });
  /** @req FR:reactor/sweep-driver/clean.merged */
  it('cancels a queued request that has no saved action', async () => {
    const r = rig({ list: board([]), state: { 'o/r#4': 'merged' } });
    r.dispatcher.dispatch({ key: 'o/r#4', kind: 'sweep', repoClass: 'catalyst' });
    expect((await r.c.sweep()).map((x) => x.reason)).toEqual(['Cleaned up: PR merged']);
    expect(r.dispatcher.list()[0]!.status).toBe('cancelled');
  });
});

describe('cleanup in the driver', () => {
  /**
   * @req FR:reactor/sweep-driver/clean.tick
   * @req FR:reactor/sweep-driver/clean.log
   */
  it('cleans at each tick, even while Auto-sweep is off, logs each one, and keeps the last 50 in the view and the file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-cdrv-'));
    const values = { 'queue.agent.auto': 'false' };
    let n = 0;
    const logs: string[] = [];
    const driver = createDriver({
      executors: [], dispatcher: createDispatcher({ file: join(dir, 'd.json') }), comments: { list: () => [], consume: () => undefined },
      registry: createRegistry({ file: join(dir, 'r.json') }), governor: createGovernor({ limits: () => parseLimits(values) }),
      sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() }, values: () => values, file: join(dir, 'drv.json'),
      log: (e) => logs.push(e),
      clean: async () => Array.from({ length: 30 }, () => ({ at: iso(T0 + n * 1000), key: `o/r#${++n}`, kind: 'review', reason: 'Cleaned up: PR merged' })),
    });
    await driver.tick();
    await driver.tick();
    const v = driver.view();
    expect(v.cleaned).toHaveLength(50);
    expect(v.cleaned![0]!.key).toBe('o/r#11');
    expect(v.cleaned![49]!.key).toBe('o/r#60');
    expect(logs.filter((e) => e === 'driver.clean')).toHaveLength(60);
    await driver.stop();
    expect(JSON.parse(readFileSync(join(dir, 'drv.json'), 'utf8')).cleaned).toHaveLength(50);
  });
});

describe('PR context cleanup', () => {
  /**
   * @req FR:reactor/sweep-driver/context.clean
   * @req FR:reactor/sweep-driver/context.history
   */
  it('closes the context of a PR that left the board merged, and keeps one still open', async () => {
    const closed: string[] = [];
    const r = rig({ list: board([row(2)]), state: { 'o/r#1': 'merged' }, contexts: { keys: () => ['o/r#1', 'o/r#2'], close: async (k) => { closed.push(k); return true; } } });
    const out = await r.c.sweep();
    expect(closed).toEqual(['o/r#1']);
    expect(out).toEqual([expect.objectContaining({ key: 'o/r#1', kind: 'context', reason: 'Closed the saved AI notes: The PR is merged' })]);
  });
});
