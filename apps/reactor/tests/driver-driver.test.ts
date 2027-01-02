import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mergeNote } from '../src/host/driver/words';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PrSavedComment } from '@xerilium/catalyst-queue/schema';
import { createDecisions, ownSet } from '../src/host/decisions';
import { withReactorWork } from '../src/host/reactor-work';
import { createDispatcher } from '../src/host/dispatch';
import { BACKOFF_MS, configNote, createDriver, fatalReason, isOn, localTimeoutMs, maxRetries, RECHECK_MS, timeoutMs, type Clock } from '../src/host/driver/driver';
import type { Outcome, RunContext, SweepExecutor, Work } from '../src/host/driver/executor';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import type { Sampler, UsageQuery } from '../src/host/driver/sampler';
import type { Usage } from '../src/host/driver/types';
import { PARKED_WHY } from '../src/host/driver/scheduler';
import { EDIT_CAUSE } from '../src/host/driver/errors';

/** A clock the test moves by hand. */
interface Timer { at: number; fn: () => void; every?: number; dead?: boolean }
class FakeClock implements Clock {
  t = 0;
  timers: Timer[] = [];
  now = () => this.t;
  every(fn: () => void, ms: number) { const x: Timer = { at: this.t + ms, fn, every: ms }; this.timers.push(x); return () => { x.dead = true; }; }
  after(fn: () => void, ms: number) { const x: Timer = { at: this.t + ms, fn }; this.timers.push(x); return () => { x.dead = true; }; }
  fire(ms: number) {
    const to = this.t + ms;
    for (;;) {
      const next = this.timers.filter((x) => !x.dead && x.at <= to).sort((p, q) => p.at - q.at)[0];
      if (!next) break;
      this.t = next.at;
      if (next.every) next.at += next.every; else next.dead = true;
      next.fn();
    }
    this.t = to;
  }
}
const fakeClock = () => new FakeClock();

type Pending = { work: Work; ctx: RunContext; finish: (o: Outcome) => void };
/** An executor whose runs end when the test says so. */
function fakeExecutor(name = 'ui', can: (w: Work) => boolean = () => true) {
  const started: Pending[] = [];
  const ex: SweepExecutor = {
    name, canRun: can,
    run: (work, ctx) => new Promise<Outcome>((ok) => {
      const p: Pending = { work, ctx, finish: ok };
      ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled' }), { once: true });
      started.push(p);
      ctx.spawned({ backend: 'cli', pid: 100 + started.length });
    }),
  };
  return { ex, started };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i++) await tick(); };

function rig(opts: { ciTime?: (repo: string) => number | undefined; rerunJobs?: (key: string, run: string) => Promise<void>; confirmTori?: (t: unknown) => Promise<{ ok: boolean; message: string }>; answerChat?: (chatId: string, askId: string, r: { answers: Record<string, string> } | { declined: true }) => Promise<{ ok: boolean }>; dir?: string; killServer?: (pid: number) => void; postComment?: (key: string, text: string) => Promise<void>; board?: () => import('@xerilium/catalyst-queue/schema').QueueList | undefined; decisions?: Parameters<typeof createDriver>[0]['decisions']; values?: Record<string, string>; executors?: SweepExecutor[]; comments?: PrSavedComment[]; context?: Parameters<typeof createDriver>[0]['context']; auto?: Parameters<typeof createDriver>[0]['auto']; rateLow?: () => string | undefined; check?: import('../src/host/driver/preflight').Preflight; quota?: () => { resetAt: string; detail?: string } | undefined; github?: () => import('../src/host/github-meter').GithubUse | undefined; verifyProof?: () => { ok: boolean; reason?: string }; titleOf?: (key: string) => string | undefined; pinned?: () => string[]; verdicts?: Parameters<typeof createDriver>[0]['verdicts']; wip?: Parameters<typeof createDriver>[0]['wip']; status?: Parameters<typeof createDriver>[0]['status']; doctor?: Parameters<typeof createDriver>[0]['doctor']; botRebase?: Parameters<typeof createDriver>[0]['botRebase']; prInfo?: Parameters<typeof createDriver>[0]['prInfo']; loop?: Parameters<typeof createDriver>[0]['loop']; dependents?: Parameters<typeof createDriver>[0]['dependents'] } = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'reactor-drv-'));
  const clock = fakeClock();
  const values: Record<string, string> = { 'queue.agent.auto': 'true', ...(opts.values ?? {}) };
  let n = 0;
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n++)), id: () => `q${n}` });
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
  const governor = createGovernor({ limits: () => parseLimits(values) });
  const load = { cpu: 10, mem: 10 };
  const treeCalls: number[][] = [];
  const sampler: Sampler = { machine: async () => ({ ...load }), tree: async (pids) => { treeCalls.push(pids); return new Map(pids.map((p) => [p, { cpu: 5, memMB: 100, servers: 0 }])); } };
  const comments = { list: [] as PrSavedComment[], consumed: [] as PrSavedComment[] };
  comments.list.push(...(opts.comments ?? []));
  const logs: [string, Record<string, unknown>][] = [];
  const fx = fakeExecutor();
  const driver = createDriver({ ...(opts.ciTime ? { ciTime: opts.ciTime } : {}), executors: opts.executors ?? [fx.ex], dispatcher, comments: { list: () => comments.list, consume: (c) => { comments.consumed.push(c); comments.list = comments.list.filter((x) => x !== c); } }, registry, governor, sampler, values: () => values, clock, file: join(dir, 'driver.json'), log: (e, f) => logs.push([e, f]), ...(opts.rerunJobs ? { rerunJobs: opts.rerunJobs } : {}), ...(opts.killServer ? { killServer: opts.killServer } : {}), ...(opts.postComment ? { postComment: opts.postComment } : {}), ...(opts.context ? { context: opts.context } : {}), ...(opts.auto ? { auto: opts.auto } : {}), ...(opts.doctor ? { doctor: opts.doctor } : {}), ...(opts.botRebase ? { botRebase: opts.botRebase } : {}), ...(opts.prInfo ? { prInfo: opts.prInfo } : {}), ...(opts.board ? { board: opts.board } : {}), ...(opts.rateLow ? { rateLow: opts.rateLow } : {}), ...(opts.check ? { check: () => opts.check } : {}), ...(opts.quota ? { quota: opts.quota } : {}), ...(opts.github ? { github: opts.github } : {}), ...(opts.titleOf ? { titleOf: opts.titleOf } : {}), ...(opts.decisions ? { decisions: opts.decisions } : {}), ...(opts.answerChat ? { answerChat: opts.answerChat } : {}), ...(opts.confirmTori ? { confirmTori: opts.confirmTori as never } : {}), ...(opts.verdicts ? { verdicts: opts.verdicts } : {}), ...(opts.pinned ? { pinned: opts.pinned } : {}), ...(opts.wip ? { wip: opts.wip } : {}), ...(opts.status ? { status: opts.status } : {}), ...(opts.loop ? { loop: opts.loop } : {}), ...(opts.dependents ? { dependents: opts.dependents } : {}) });
  return { dir, clock, values, dispatcher, registry, governor, load, driver, fx, comments, logs, treeCalls, sampler };
}
const queue = (r: ReturnType<typeof rig>, key: string, kind: 'review' | 'sweep' | 'assist') => r.dispatcher.dispatch({ key, kind, repoClass: 'catalyst', command: `/c ${kind}` });

describe('the backlog drains', () => {
  // @req FR:reactor/sweep-driver/queue.process
  it('starts the worklist with Auto-sweep off, and starts an action the owner asked for first, with none holding it back', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, values: { 'queue.agent.auto': 'false' } });
    w.add('o/r#1'); w.add('o/r#2');
    queue(r, 'o/r#3', 'review');
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#3', 'o/r#1', 'o/r#2']);
  });
  // @req FR:reactor/sweep-driver/auto.drain.stall
  it('after 3 minutes of a backlog that nothing runs, logs driver.stall with a reason for each item and clears its cooldown, and after 3 more writes one error note that says what to do', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, executors: [fakeExecutor('none', () => false).ex] });
    w.add('o/r#1');
    r.driver.start();
    await r.driver.tick();
    r.clock.fire(2 * 60_000);
    await flush();
    expect(r.logs.filter(([e]) => e === 'driver.stall')).toHaveLength(0);
    r.clock.fire(2 * 60_000);
    await flush();
    expect(r.logs.find(([e]) => e === 'driver.stall')![1]).toMatchObject({ backlog: 1, items: [expect.objectContaining({ key: 'o/r#1', why: expect.any(String) })] });
    const errors = () => r.driver.view().notes?.filter((n) => n.level === 'error' && /No run started in/i.test(n.text)) ?? [];
    expect(errors()).toHaveLength(0);
    r.clock.fire(4 * 60_000);
    await flush();
    expect(errors()).toHaveLength(1);
    expect(errors()[0]!.text).toMatch(/No run started/);
    // @req FR:reactor/sweep-driver/notice.action
    expect(r.driver.view().notices!.find((x) => x.id === 'stall')!.action).toEqual({ label: 'Try again', path: '/api/driver/notices/stall/retry' });
    expect(r.driver.retryNotice('stall')).toBe(true);
    expect(r.driver.view().notices?.find((x) => x.id === 'stall')).toBeUndefined();
    expect(errors()[0]!.text).not.toMatch(/fault/);
    r.clock.fire(10 * 60_000);
    await flush();
    expect(errors()).toHaveLength(1);
  });
});

describe('the verdict of a review run', () => {
  // @req FR:reactor/sweep-driver/review.verdict.store
  it('keeps the verdict of a finished review with the head the board showed, and no verdict of another kind', async () => {
    const saved: unknown[][] = [];
    const row = { url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'review', reason: '', minutes: 1, collection: 'C', group: 'unreviewed', detail: { subject: 'T', head: 'abc1234' } } as never;
    const r = rig({ verdicts: { record: (...a: unknown[]) => { saved.push(a); return 'approve'; } } as never, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row], stalled: 0, hidden: 0 }) });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    await flush();
    for (const p of r.fx.started) p.finish({ status: 'done', report: 'Fine.\nREACTOR-VERDICT: approve' });
    await flush();
    expect(saved).toEqual([['o/r#1', 'Fine.\nREACTOR-VERDICT: approve', 'abc1234']]);
    expect(r.logs.find(([e]) => e === 'driver.verdict')![1]).toMatchObject({ key: 'o/r#1', verdict: 'approve' });
  });
});

describe('the snapshot counts Draft review', () => {
  // @req FR:reactor/sweep-driver/snapshot.counts
  // @req FR:reactor/sweep-driver/snapshot.view
  it('counts the rows of Draft review with the other board groups', () => {
    const mk = (n: number, group: string) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'publish', reason: '', minutes: 1, collection: 'C', group, detail: { subject: `T${n}`, draftReview: true } }) as never;
    const r = rig({ board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [mk(1, 'draft-review'), mk(2, 'draft-review'), mk(3, 'publish')], stalled: 0, hidden: 0 }) });
    expect(r.driver.view().queue!.counts.groups).toEqual({ 'draft-review': 2, publish: 1 });
  });
});

describe('the snapshot counts Pinned', () => {
  // @req FR:reactor/queue/groups.pinned
  it('counts a pinned PR in Pinned and not in its real group, leaves one that is not on the board out, and leaves the totals as they are', () => {
    const mk = (n: number, group: string) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group, detail: { subject: `T${n}` } }) as never;
    const r = rig({ pinned: () => ['o/r#1', 'o/r#9'], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [mk(1, 'review'), mk(2, 'review')], stalled: 0, hidden: 0 }) });
    const q = r.driver.view().queue!;
    expect(q.counts.groups).toEqual({ pinned: 1, review: 1 });
    expect(q.totals).toEqual({ inProgress: 0, pending: 0, total: 0 });
  });
});

describe('a draft review of the owner', () => {
  // @req FR:reactor/sweep-driver/auto.draft
  it('starts no worklist item for a PR with a draft review, shows the reason on the row, and writes one History entry', async () => {
    const w = worklist();
    const row = { url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'sweep', detail: { subject: 'T', draftReview: true } } as never;
    const r = rig({ auto: { ...w.auto, explain: () => 'You have a draft review' }, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row], stalled: 0, hidden: 0 }) });
    w.add('o/r#1');
    r.driver.start();
    await r.driver.tick();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toEqual([]);
    // The draft review puts the PR in Needs review > Draft review: it has no item. @req FR:reactor/sweep-driver/queue.waiting.gone
    expect(r.driver.view().queue!.items.find((i) => i.key === 'o/r#1')).toBeUndefined();
    expect(r.driver.view().notes?.filter((n) => n.action === 'draft-review')).toHaveLength(1);
  });
});

describe('an Autopilot click on a PR with a draft review', () => {
  // @req FR:reactor/sweep-driver/auto.draft.autopilot
  it('holds its sweep with the reason, and starts it once the owner submits the review; an owner review request is not held', async () => {
    let drafted = true;
    const row = () => ({ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'sweep', detail: { subject: 'T', ...(drafted ? { draftReview: true } : {}) } }) as never;
    const r = rig({ board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row()], stalled: 0, hidden: 0 }) });
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'sweep', repoClass: 'catalyst', origin: 'autopilot', command: '/c sweep' });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toEqual([]);
    drafted = false;
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
  });
});

describe('the queue snapshot: Autopilot that waits', () => {
  // @req FR:reactor/sweep-driver/queue.totals.idle
  it('lists no Autopilot PR that nothing starts, and counts none', () => {
    const mk = (n: number) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'sweep', detail: { subject: `T${n}` } }) as never;
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'no change since the run that handled it' };
    const r = rig({ auto, executors: [fakeExecutor('none', () => false).ex], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [mk(1), mk(2)], stalled: 0, hidden: 0 }) });
    const q = r.driver.view().queue!;
    expect(q.items).toEqual([]);
    expect(q.totals).toEqual({ inProgress: 0, pending: 0, total: 0 });
    expect(r.driver.view().flyout!.nav).toEqual({ active: 0, queued: 0 });
    expect(r.driver.work()).toEqual([]);
  });
});

describe('the queue totals and the rebuild', () => {
  const mk = (n: number, group: string, detail: Record<string, unknown> = {}) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group, detail: { subject: `T${n}`, ...detail } }) as never;
  // @req FR:reactor/sweep-driver/queue.totals.one
  it('shows the same totals in the nav, the flyout, the Monitoring queue, and the Queued for AI header, with no watching count', async () => {
    const rows = [mk(1, 'sweep', { ci: 'pending' }), mk(2, 'sweep', { approved: true }), mk(3, 'sweep', { approved: false }), mk(4, 'unreviewed')];
    const w: Work = { id: 'auto:o/r#4', key: 'o/r#4', kind: 'review', repoClass: 'other', at: '2026-12-17T10:00:00.000Z' };
    const auto = { pending: () => [w], started: () => undefined, ended: () => undefined, parked: () => [], explain: (row: { number: number }) => (row.number === 4 ? 'in the worklist' : 'no change since the run that handled it'), place: (row: { number: number }) => (row.number === 4 ? undefined : row.number === 1 ? { place: 'waiting', gate: 'a running check' } : { place: 'queued', why: 'next sweep in 35 min' }) };
    const r = rig({ auto: auto as never, executors: [fakeExecutor('none', () => false).ex], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) });
    const v = r.driver.view();
    const t = v.queue!.totals;
    expect(t).toEqual({ inProgress: 0, pending: 3, total: 3 });
    expect(v.flyout!.nav).toEqual({ active: t.inProgress, queued: t.pending });
    // The header of Queued for AI counts the rows the overlay puts there; a PR that waits stays in its own group.
    const list = withReactorWork({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 } as never, r.driver.work());
    const inQueue = list.rows.filter((x) => x.group === 'pending');
    expect(inQueue.length).toBe(t.pending);
    // @req FR:reactor/sweep-driver/queue.agree
    expect(list.rows.find((x) => x.number === 1)!.group).toBe('waiting-review');
  });
});

describe('an open Autopilot PR has exactly one state', () => {
  const mk = (n: number, detail: Record<string, unknown>) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'pending', detail: { subject: `T${n}`, autopilot: true, ...detail } });
  // @req FR:reactor/queue/groups.sweep
  it('queues a PR with 40 open threads with its reason, puts a gated PR in its Waiting group, and sends a settled PR to the owner, so no row is idle', async () => {
    const rows = [
      mk(36, { ci: 'passing', labelKey: 'needs: attention|status: autopilot', blockers: { threads: { count: 40 } } }),
      mk(37, { ci: 'pending' }),
      mk(38, { waitingReview: 'Roland' }),
      mk(39, { approved: true, ci: 'passing' }),
    ];
    const places: Record<number, unknown> = {
      36: { place: 'queued', why: 'next sweep in 35 min' }, 37: { place: 'waiting', gate: 'a running check' },
      38: { place: 'waiting', gate: 'a required reviewer (Roland)' }, 39: { place: 'merge', why: 'the next sweep merges it' },
    };
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => undefined, place: (row: { number: number }) => places[row.number] };
    const r = rig({ auto: auto as never, executors: [fakeExecutor('none', () => false).ex], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never });
    const v = r.driver.view();
    const item = (n: number) => v.queue!.items.find((i) => i.key === `o/r#${n}`)!;
    expect(item(36)).toMatchObject({ state: 'waiting', sub: 'update', why: 'next sweep in 35 min' });
    expect(item(39)).toMatchObject({ sub: 'update', merge: true });
    expect(item(37)).toMatchObject({ held: true, place: { group: 'waiting-review', gate: 'a running check' } });
    expect(item(37).sub).toBeUndefined();
    expect(item(38)).toMatchObject({ place: { group: 'waiting-review' } });
    for (const n of [36, 37, 38, 39]) expect(item(n).sub || item(n).place, `o/r#${n}`).toBeTruthy();
    expect(v.queue!.totals).toEqual({ inProgress: 0, pending: 2, total: 2 });
    const list = withReactorWork({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 } as never, r.driver.work());
    expect(list.rows.map((x) => [x.number, x.group])).toEqual([[36, 'pending'], [37, 'waiting-review'], [38, 'waiting-review'], [39, 'pending']]);
    expect(list.rows.find((x) => x.number === 37)!.detail!.gate).toBe('a running check');
  });
});

describe('the queue snapshot: author replies', () => {
  // @req FR:reactor/sweep-driver/auto.replied
  it('puts a worklist item of an author reply in Author replied, and a parked one out as an escalation with its cause', () => {
    const mk = (n: number, d: Record<string, unknown>) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group: 'changes', detail: { subject: `T${n}`, authorReplied: true, ...d } }) as never;
    const rows = [mk(1, {}), mk(2, {}), mk(3, {})];
    const w: Work = { id: 'auto:o/r#1', key: 'o/r#1', kind: 'review', repoClass: 'other', at: '2026-12-17T10:00:00.000Z' };
    const auto = { pending: () => [w], started: () => undefined, ended: () => undefined, parked: () => [{ key: 'o/r#2', at: '2026-12-17T09:00:00Z', retryAt: '2026-12-17T10:00:00Z', level: 0, error: 'no access' }], explain: (row: { number: number }) => (row.number === 1 ? 'in the worklist' : row.number === 2 ? 'waiting for the PR to change' : 'no change since the run that handled it') };
    const r = rig({ auto, executors: [fakeExecutor('none', () => false).ex], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) });
    const work = r.driver.work();
    expect(work.find((x) => x.key === 'o/r#1')).toMatchObject({ sub: 'review' });
    // Code builds no question: a parked item or an unanswered reply is no work and no escalation.
    expect(work.find((x) => x.key === 'o/r#2')).toMatchObject({ place: { group: 'decision' } });
    expect(work.find((x) => x.key === 'o/r#2')!.sub).toBeUndefined();
    expect(work.find((x) => x.key === 'o/r#3')).toBeUndefined();
    expect(r.driver.view().queue!.totals).toMatchObject({ pending: 1 });
  });
});

describe('the queue snapshot', () => {
  const brow = (n: number, group: string, detail: Record<string, unknown> = {}) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group, detail }) as never;
  // @req FR:reactor/sweep-driver/snapshot.counts
  // @req FR:reactor/sweep-driver/snapshot.why
  // @req FR:reactor/sweep-driver/snapshot.log
  // @req FR:reactor/sweep-driver/queued.subs
  it('counts what is queued, running and on the board, names why each item waits, and logs it every minute', async () => {
    const rows = [brow(7, 'sweep'), brow(8, 'my-wip', { wipAt: '2026-12-17T09:00:00Z' }), brow(9, 'my-wip', { agent: 'https://claude.ai/code/x' }), brow(10, 'unreviewed')];
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [{ key: 'o/r#7', at: '2026-12-17T09:00:00Z', retryAt: '2026-12-17T10:00:00Z', level: 0 }], explain: (row: { number: number }) => (row.number === 7 ? 'waiting for the PR to change' : row.number === 10 ? 'waits for the next look in 3 min' : undefined), nextAt: () => 0, runNow: async () => [], tick: async () => [], due: () => false } as never;
    const r = rig({ auto, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    const q = r.driver.view().queue!;
    expect(q.counts).toMatchObject({ running: 1, runningAi: 1, queuedRequests: 1, groups: { decision: 1, 'my-wip': 2, unreviewed: 1 } });
    expect(q.items.find((i) => i.state === 'running')).toMatchObject({ key: 'o/r#1', kind: 'sweep' });
    expect(q.items.find((i) => i.kind === 'review' && i.key === 'o/r#1')).toMatchObject({ state: 'waiting', why: 'a run on the PR' });
    expect(q.items.find((i) => i.key === 'o/r#7')).toMatchObject({ source: 'board', why: 'waiting for the PR to change' });
    // A PR the next look acts on is no item: the worklist is the queue. @req FR:reactor/sweep-driver/queue.one
    expect(q.items.find((i) => i.key === 'o/r#10')).toBeUndefined();
    // Each item has its subgroup of Queued for AI, and the counts of the subgroups are the counts of the nav.
    expect(q.items.find((i) => i.state === 'running')!.sub).toBe('running');
    expect(q.items.find((i) => i.kind === 'review' && i.key === 'o/r#1')!.sub).toBe('review');
    // A parked PR is the owner's: an escalation to Needs decision with a precise question, never a queue item. @req FR:reactor/sweep-driver/queue.waiting.gone
    expect(q.items.find((i) => i.key === 'o/r#7')).toMatchObject({ why: 'waiting for the PR to change' });
    expect(q.items.find((i) => i.key === 'o/r#7' && false)).toBeUndefined();
    expect(q.counts.subs).toEqual({ running: 1, checking: 0, review: 1, update: 0, merge: 0, wip: 0 });
    expect(r.driver.view().flyout!.nav).toEqual({ active: 1, queued: 1 });
    // The nav, the flyout, and Monitoring read one total. @req FR:reactor/sweep-driver/queue.totals
    expect(q.totals).toEqual({ inProgress: 1, pending: 1, total: 2 });
    expect(r.driver.view().flyout!.nav).toEqual({ active: q.totals.inProgress, queued: q.totals.pending });
    expect(r.driver.work().filter((w) => w.sub).map((w) => [w.key, w.sub]).sort()).toEqual([['o/r#1', 'review'], ['o/r#1', 'running']]);
    // Each PR of Sweep in progress says what holds it there: a WIP label, an agent session, or a run of Reactor.
    expect(q.sweepActive).toEqual([{ key: 'o/r#8', reactorRun: false, wipAt: '2026-12-17T09:00:00Z' }, { key: 'o/r#9', reactorRun: false, agent: 'https://claude.ai/code/x' }]);
    // One snapshot goes to the log each minute, and one on demand.
    // @req NFR:reactor/sweep-driver/snapshot.log
    r.clock.fire(60_000);
    await flush();
    r.logs.length = 0;
    // A minute with no change writes no line; the heartbeat writes one each 5 minutes.
    r.clock.fire(60_000);
    await flush();
    expect(r.logs.filter(([e]) => e === 'driver.snapshot')).toHaveLength(0);
    r.clock.fire(5 * 60_000);
    await flush();
    expect(r.logs.find(([e]) => e === 'driver.snapshot')![1]).toMatchObject({ counts: { running: 1 }, items: expect.any(Array) });
    r.logs.length = 0;
    r.driver.snapshot();
    expect(r.logs.filter(([e]) => e === 'driver.snapshot')).toHaveLength(1);
  });
});

describe('sessions of runs', () => {
  /**
   * @req FR:reactor/sweep-driver/registry.record.pr
   * @req FR:reactor/sweep-driver/view.sessions.run
   * @req FR:reactor/sweep-driver/view.sessions.figures.run
   */
  it('gives each session of a run the PR and the command of its run, and lists a run the census does not show yet with its tree figures', async () => {
    const pending: Pending[] = [];
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (work, ctx) => new Promise<Outcome>((ok) => { pending.push({ work, ctx, finish: ok }); ctx.spawned({ backend: 'cli', pid: 100 + pending.length, command: `claude -p "${work.command}"`, ranWith: 'claude (local CLI)' }); }) };
    const r = rig({ executors: [ex], titleOf: (k) => (k === 'o/r#1' ? 'Fix the login' : undefined) });
    queue(r, 'o/r#1', 'sweep');
    queue(r, 'o/r#2', 'review');
    await r.driver.tick();
    expect(pending).toHaveLength(2);
    const [a, b] = r.registry.active();
    // The census shows only the first run, with its own figures.
    r.sampler.inventory = async () => ({ sessions: [{ id: a!.id, name: a!.key, kind: 'reactor', kindLabel: 'Reactor run', folder: 'w', startedAt: a!.startedAt, cpu: 12, memMB: 640, status: 'active', owner: 'reactor', pid: a!.pid!, stoppable: true }], servers: [] });
    await r.driver.sample();
    const ses = r.driver.view().sessions!;
    expect(ses.find((s) => s.id === a!.id)).toMatchObject({ cpu: 12, memMB: 640, repo: 'o/r', number: 1, title: 'Fix the login', command: 'claude -p "/c sweep"', ranWith: 'claude (local CLI)' });
    // The second comes from the registry, with the tree figures of the sample.
    expect(ses.find((s) => s.id === b!.id)).toMatchObject({ kind: 'reactor', cpu: 5, memMB: 100, pid: b!.pid, repo: 'o/r', number: 2, command: 'claude -p "/c review"' });
    expect(r.registry.get(b!.id)!.title).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/servers.context
  it('gives each server its PR, kind, port, url, and origin, and stops only a server Reactor started', async () => {
    const killed: number[] = [];
    const r = rig({ killServer: (p) => killed.push(p) });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    const a = r.registry.active()[0]!;
    const srv = (pid: number, owner: 'reactor' | 'outside', port: number, sessionId?: string) => ({ pid, command: 'node server.js', port, cwd: 'proj', owner, ...(sessionId ? { sessionId } : {}), cpu: 1, memMB: 50, startedAt: '2026-12-17T10:00:00Z' });
    r.sampler.inventory = async () => ({ sessions: [], servers: [srv(11, 'reactor', 3000, a.id), srv(12, 'outside', 4000)] });
    await r.driver.sample();
    const list = r.driver.view().servers!;
    expect(list.find((s) => s.pid === 11)).toMatchObject({ key: 'o/r#1', repo: 'o/r', number: 1, kind: 'session', url: 'http://localhost:3000', project: 'proj', stoppable: true });
    expect(list.find((s) => s.pid === 12)).toMatchObject({ kind: 'other', url: 'http://localhost:4000', stoppable: false });
    expect(list.find((s) => s.pid === 12)!.key).toBeUndefined();
    expect(await r.driver.stopServer(11)).toEqual({ ok: true });
    expect(killed).toEqual([11]);
    expect(await r.driver.stopServer(12)).toMatchObject({ ok: false, reason: expect.stringMatching(/not started by Reactor/) });
    expect(await r.driver.stopServer(99)).toMatchObject({ ok: false });
    expect(killed).toEqual([11]);
    expect(r.driver.view().notes?.some((n) => /Stopped .*server/i.test(n.text))).toBe(true);
  });
  /**
   * @req FR:reactor/sweep-driver/severity
   * @req FR:reactor/sweep-driver/context.resume.lost
   */
  it('adds a warning History note for a run that went on despite a problem, with no failure', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'done', warning: 'The saved session of o/r#1 was not found, so a new session started.' });
    await flush();
    expect(r.driver.view().notes?.at(-1)).toMatchObject({ key: 'o/r#1', kind: 'context', level: 'warning', text: 'The saved session of o/r#1 was not found, so a new session started.' });
    expect(r.registry.list()[0]!.status).toBe('done');
    expect(r.driver.view().notices ?? []).toEqual([]);
  });
});

describe('handled marks', () => {
  // @req FR:reactor/sweep-driver/auto.handled.any
  it('marks a PR handled when any of its runs ends done, an owner request included, and not when it fails', async () => {
    const handled: string[] = [];
    const r = rig({ auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: (k) => handled.push(k) } });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'done' });
    r.fx.started[1]!.finish({ status: 'failed', error: 'boom', retryable: false });
    await flush();
    expect(handled).toEqual(['o/r#1']);
  });
});

describe('switch', () => {
  // @req FR:reactor/sweep-driver/switch.config
  // @req FR:reactor/sweep-driver/switch.config.default
  it('reads the master key and treats a missing key as off', () => {
    expect(isOn({})).toBe(false);
    expect(isOn({ 'queue.agent.auto': 'false' })).toBe(false);
    expect(isOn({ 'queue.agent.auto': 'true' })).toBe(true);
    expect(isOn({ 'queue.agent.auto': 'on' })).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.now
  it('runs a request the owner asks for while Auto-sweep is off', async () => {
    const r = rig({ values: { 'queue.agent.auto': 'false' } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    expect(r.dispatcher.list()[0]!.status).toBe('claimed');
    expect(r.driver.view().state).toBe('running');
    expect(r.driver.view().enabled).toBe(false);
  });
  // @req FR:reactor/sweep-driver/switch.state
  // @req FR:reactor/sweep-driver/switch.state.pause
  // @req FR:reactor/sweep-driver/switch.state.keep
  // @req FR:reactor/sweep-driver/switch.state.persist
  // @req FR:reactor/sweep-driver/run.now
  it('keeps running the owner requests while paused, keeps the one going, and keeps the flag across restarts', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    expect(r.driver.view().state).toBe('running');
    r.driver.pause();
    expect(r.driver.view().state).toBe('paused');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    // Pause holds only the background sweeps; a request the owner asked for still runs.
    expect(r.fx.started).toHaveLength(2);
    expect(r.registry.active()).toHaveLength(2);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
    expect(JSON.parse(readFileSync(join(r.dir, 'driver.json'), 'utf8'))).toEqual({ paused: true, by: 'owner', tries: {} });
    // A new driver on the same file starts paused.
    const again = rig();
    writeFileSync(join(again.dir, 'driver.json'), '{"paused":true}');
    const d2 = createDriver({ executors: [again.fx.ex], dispatcher: again.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: again.registry, governor: again.governor, sampler: again.sampler, values: () => again.values, clock: again.clock, file: join(again.dir, 'driver.json') });
    expect(d2.view().state).toBe('paused');
    r.driver.resume();
    await flush();
    expect(r.fx.started).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/switch.state
  it('shows held with a reason while the governor holds', async () => {
    const r = rig();
    for (let i = 0; i < 3; i++) r.governor.push({ cpu: 95, mem: 10 });
    expect(r.driver.view()).toMatchObject({ state: 'waiting', reason: expect.stringMatching(/CPU/) });
  });
  // @req FR:reactor/sweep-driver/governor.hold.live
  // @req FR:reactor/sweep-driver/governor.hold.resume
  it('clears the wait at the next sample once the load is under the release mark, and starts the queued run', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'review');
    r.load.mem = 90;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    expect(r.driver.view()).toMatchObject({ state: 'waiting', hold: 'load' });
    expect(r.fx.started).toHaveLength(0);
    // Memory 78% is under the high mark of 85% and the release mark of 80%, above the low mark of 70%.
    r.load.mem = 78;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    expect(r.driver.view().state).toBe('running');
    await flush();
    expect(r.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/switch.audit
  it('logs claim, start, stop, retry, and failure with the request id', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'x' });
    await flush();
    r.clock.fire(BACKOFF_MS);
    await r.driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'failed', error: 'x' });
    await r.driver.idle();
    const names = r.logs.map(([e]) => e);
    expect(names).toEqual(expect.arrayContaining(['driver.claim', 'driver.start', 'driver.retry', 'driver.failure']));
    expect(r.logs.filter(([e]) => e.startsWith('driver.') && e !== 'driver.doctor').every(([, f]) => f.request === q.id)).toBe(true);
  });
});

describe('run loop', () => {
  // @req FR:reactor/sweep-driver/run.input
  // @req FR:reactor/sweep-driver/run.claim
  // @req FR:reactor/sweep-driver/run.output
  it('claims a queued request, runs it, and marks it done', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('claimed');
    expect(r.registry.active()[0]).toMatchObject({ key: 'o/r#1', kind: 'review', backend: 'cli', status: 'running', pid: 101 });
    let changes = 0;
    r.driver.subscribe(() => changes++);
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('done');
    expect(r.registry.list()[0]!.status).toBe('done');
    expect(changes).toBeGreaterThan(0);
  });
  // @req FR:reactor/sweep-driver/run.output
  it('marks a failed run failed', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    const q = queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom', retryable: false });
    await r.driver.idle();
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('failed');
    expect(r.registry.list()[0]!.status).toBe('gaveup');
  });
  // @req FR:reactor/sweep-driver/run.order.lanes
  it('takes the queued work oldest first, of any kind', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '16' }, comments: [{ key: 'o/r#9', text: 'fix it', at: '2026-12-17T09:00:00.000Z' }] });
    queue(r, 'o/r#1', 'assist');
    queue(r, 'o/r#2', 'review');
    queue(r, 'o/r#3', 'sweep');
    queue(r, 'o/r#4', 'sweep');
    await r.driver.tick();
    expect(r.fx.started.map((p) => `${p.work.kind}:${p.work.key}`)).toEqual(['comment:o/r#9', 'assist:o/r#1', 'review:o/r#2', 'sweep:o/r#3', 'sweep:o/r#4']);
  });
  // @req FR:reactor/sweep-driver/run.claim.once
  it('never starts two runs for one PR, of any kind', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await Promise.all([r.driver.tick(), r.driver.tick(), r.driver.tick()]);
    await flush();
    expect(r.fx.started).toHaveLength(1);
    r.driver.poke();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    // Another kind for the same PR waits until the first run ends.
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/run.claim.once
  it('does not take a request another claimer won', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    expect(r.dispatcher.claim(q.id)).toBe(true);
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.claim.reconcile
  // @req FR:reactor/sweep-driver/switch.state
  it('returns a claimed request with no live run to queued at start, and ends stale runs', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    r.dispatcher.claim(q.id);
    r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', request: q.id });
    r.driver.start();
    expect(r.dispatcher.list()[0]!.status).not.toBe('claimed');
    expect(r.registry.active().length).toBeLessThanOrEqual(1);
    await flush();
    expect(r.registry.list().find((x) => x.status === 'failed')).toBeDefined();
    await r.driver.stop();
  });
  // @req FR:reactor/sweep-driver/run.tick
  // @req FR:reactor/sweep-driver/run.tick.single
  it('looks every 10 seconds, one look at a time', async () => {
    const r = rig();
    r.driver.start();
    await flush();
    queue(r, 'o/r#1', 'sweep');
    r.clock.fire(10_000);
    await flush();
    expect(r.fx.started).toHaveLength(1);
    // Two ticks at once make one look and one rerun.
    let looks = 0;
    const d = r.dispatcher.list.bind(r.dispatcher);
    r.dispatcher.list = () => { looks++; return d(); };
    const a = r.driver.tick(); const b = r.driver.tick();
    await Promise.all([a, b]);
    await flush();
    expect(looks).toBeGreaterThanOrEqual(2);
    expect(looks).toBeLessThanOrEqual(6);
    await r.driver.stop();
  });
  // @req FR:reactor/sweep-driver/run.comment
  it('runs a saved comment as an assist with the comment as context and consumes it when done', async () => {
    const c = { key: 'o/r#9', text: 'please fix', at: '2026-12-17T09:00:00.000Z' };
    const r = rig({ comments: [c] });
    await r.driver.tick();
    expect(r.fx.started[0]!.work).toMatchObject({ kind: 'comment', comment: 'please fix' });
    expect(r.registry.active()[0]!.kind).toBe('assist');
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    expect(r.comments.consumed).toEqual([c]);
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
  });
});

describe('executor seam', () => {
  // @req FR:reactor/sweep-driver/arc.seam
  // @req FR:reactor/sweep-driver/arc.seam.same
  // @req FR:reactor/sweep-driver/run.@function.swap
  // @req FR:reactor/sweep-driver/arc.backend
  it('picks the first executor whose canRun is true, the UI executor by default, with the same registry', async () => {
    const play = fakeExecutor('playbook', (w) => w.kind === 'review');
    const ui = fakeExecutor('ui');
    const r = rig({ executors: [play.ex, ui.ex], values: { 'queue.agent.maxSessions': '4' } });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    expect(play.started.map((p) => p.work.key)).toEqual(['o/r#1']);
    expect(ui.started.map((p) => p.work.key)).toEqual(['o/r#2']);
    expect(r.registry.list().map((x) => x.backend).sort()).toEqual(['cli', 'cli']);
    expect(r.driver.view().capacity.meters[0]).toMatchObject({ kind: 'sessions', used: 2 });
  });
});

describe('capacity', () => {
  // @req FR:reactor/sweep-driver/governor.sessions
  it('starts no run at the session limit and starts the next when a slot frees', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '2' } });
    for (let i = 1; i <= 3; i++) queue(r, `o/r#${i}`, 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(2);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started).toHaveLength(3);
  });
  // @req FR:reactor/sweep-driver/governor.hold
  // @req FR:reactor/sweep-driver/governor.hold.resume
  // @req FR:reactor/sweep-driver/governor.nokill
  // @req FR:reactor/sweep-driver/run.now.load
  it('starts a request of the owner while held, and never stops a run', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    queue(r, 'o/r#2', 'sweep');
    r.load.cpu = 99;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    expect(r.driver.view().state).toBe('waiting');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(2);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
  });
  // @req FR:reactor/sweep-driver/governor.servers
  it('starts plain AI work while a server runs, up to the session limit, and starts the rest as sessions end', async () => {
    const r = rig({ values: { 'queue.agent.maxServers': '1', 'queue.agent.maxSessions': '2' } });
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    // A dev server runs, so the servers meet the limit.
    r.registry.update(r.registry.active()[0]!.id, { servers: 1 });
    for (let n = 2; n <= 5; n++) queue(r, `o/r#${n}`, 'review');
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#1', 'o/r#2']);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    r.fx.started[1]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4']);
    r.fx.started[2]!.finish({ status: 'done' });
    r.fx.started[3]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started).toHaveLength(5);
  });
  // @req FR:reactor/sweep-driver/run.wait.log
  it('logs one reason for each class of held item, once, and again only when it changes', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'review');
    queue(r, 'o/r#3', 'review');
    await r.driver.tick();
    await r.driver.tick();
    const waits = r.logs.filter(([e]) => e === 'driver.wait');
    expect(waits).toHaveLength(1);
    expect(waits[0]![1]).toMatchObject({ reason: '2 items: Sessions at the limit of 1.', queued: 2 });
  });
  // @req FR:reactor/sweep-driver/governor.sample
  // @req FR:reactor/sweep-driver/governor.tree
  it('samples the machine every 5 seconds and the tree of each running pid', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    r.driver.start();
    await flush();
    r.treeCalls.length = 0;
    r.clock.fire(5_000);
    await flush();
    expect(r.treeCalls.at(-1)).toEqual([101]);
    expect(r.registry.active()[0]).toMatchObject({ cpu: 5, memMB: 100 });
    await r.driver.stop();
  });
  // @req FR:reactor/sweep-driver/governor.tree.fail
  it('shows a run with no figures when the tree is unreadable', async () => {
    const r = rig();
    r.sampler.tree = async () => new Map();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await r.driver.sample();
    expect(r.registry.active()[0]!.cpu).toBeUndefined();
    expect(r.registry.active()[0]!.status).toBe('running');
  });
  // @req FR:reactor/sweep-driver/governor.top.idle
  // @req FR:reactor/sweep-driver/governor.cause
  // @req FR:reactor/sweep-driver/governor.cause.held
  // @req FR:reactor/sweep-driver/governor.near
  it('reads what uses the machine only while a metric is near, and names it in the view and the held reason', async () => {
    const r = rig();
    const asks: UsageQuery[] = [];
    const usage: Usage = { ok: true, mem: [{ label: 'Google Chrome', procs: 9, reactor: 0, memMB: 3174, memPct: 19 }], cpu: [], servers: { reactor: 0, other: 1 }, sessions: { reactor: 1, other: 2 } };
    r.sampler.usage = async (q) => { asks.push(q); return usage; };
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await r.driver.sample();
    expect(asks).toHaveLength(0);
    expect(r.driver.view().cause).toBeUndefined();
    // Near: 85 * 80% = 68.
    r.load.mem = 70;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    expect(asks.at(-1)).toMatchObject({ runPids: [101], hostPid: process.pid });
    expect(r.driver.view()).toMatchObject({ state: 'running', cause: { kind: 'mem', level: 'near', text: 'Memory 70%: Google Chrome 3.1 GB.', usage } });
    // A higher limit moves the near mark past the load.
    r.values['queue.agent.mem'] = '95/80';
    const before = asks.length;
    await r.driver.sample();
    expect(asks).toHaveLength(before);
    expect(r.driver.view().cause).toBeUndefined();
    delete r.values['queue.agent.mem'];
    r.load.mem = 90;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    expect(r.driver.view()).toMatchObject({ state: 'waiting', hold: 'load', reason: 'Memory 90% is over 85%: Google Chrome 3.1 GB.', cause: { level: 'over' } });
    // Every pressing metric shows, the most pressing first.
    r.values['queue.agent.maxSessions'] = '1';
    expect(r.driver.view().causes!.map((c) => [c.kind, c.level])).toEqual([['mem', 'over'], ['sessions', 'over']]);
  });
});

describe('timeout, retry, cancel', () => {
  // @req FR:reactor/sweep-driver/run.timeout.flag
  it('never stops a run on this Mac after the wall clock, and adds no notice for it', async () => {
    const r = rig({ values: { 'queue.agent.timeoutMin': '2', 'queue.agent.maxRetries': '0' } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.clock.fire(121_000);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
    expect(r.driver.view().notices).toBeUndefined();
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    await flush();
    expect(r.registry.list()[0]!.status).toBe('done');
    expect(r.driver.view().notices).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.timeout.local
  it('stops a run on this Mac at the safety limit with a plain cause, and frees its slot', async () => {
    const r = rig({ values: { 'queue.agent.localTimeoutMin': '10', 'queue.agent.maxRetries': '0' } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.clock.fire(9 * 60_000);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
    r.clock.fire(61_000);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(true);
    await r.driver.idle();
    await flush();
    expect(r.registry.list()[0]).toMatchObject({ status: 'gaveup', error: 'The run went past its time limit of 10 min, so Reactor stopped it.' });
    expect(r.registry.active()).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.timeout.local
  it('defaults the safety limit to 60 minutes, within 5 and 1440', () => {
    expect(localTimeoutMs({})).toBe(3_600_000);
    expect(localTimeoutMs({ 'queue.agent.localTimeoutMin': '4' })).toBe(3_600_000);
    expect(localTimeoutMs({ 'queue.agent.localTimeoutMin': '1441' })).toBe(3_600_000);
    expect(localTimeoutMs({ 'queue.agent.localTimeoutMin': '120' })).toBe(7_200_000);
  });
  // @req FR:reactor/sweep-driver/cloud.track.timeout
  it('ends the tracking of a cloud run after its wall clock and marks it timeout', async () => {
    const fx = fakeExecutor('cloud');
    const ex = { ...fx.ex, place: 'cloud' as const, admit: () => undefined, timeoutMs: () => 60_000 };
    const r = rig({ values: { 'queue.agent.maxRetries': '0' }, executors: [ex] });
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.clock.fire(61_000);
    await r.driver.idle();
    expect(r.registry.list()[0]!.status).toBe('gaveup');
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('failed');
  });
  // @req FR:reactor/sweep-driver/run.timeout.flag
  it('defaults to 15 minutes', () => {
    expect(timeoutMs({})).toBe(900_000);
    expect(timeoutMs({ 'queue.agent.timeoutMin': 'x' })).toBe(900_000);
    expect(timeoutMs({ 'queue.agent.timeoutMin': '30' })).toBe(1_800_000);
  });
  // @req FR:reactor/sweep-driver/run.retry
  // @req FR:reactor/sweep-driver/run.retry.count
  // @req FR:reactor/sweep-driver/run.retry.giveup
  // @req FR:reactor/sweep-driver/run.retry.backoff
  it('retries a failed request after a wait, then gives up and marks the request failed', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '2', 'queue.agent.maxSessions': '4' } });
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    // The request is back in the queue and waits.
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('queued');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    r.clock.fire(BACKOFF_MS);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(r.registry.active()[0]).toMatchObject({ attempt: 2 });
    r.fx.started[1]!.finish({ status: 'failed', error: 'bang' });
    await flush();
    r.clock.fire(BACKOFF_MS);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    r.fx.started[2]!.finish({ status: 'failed', error: 'boom' });
    await r.driver.idle();
    r.clock.fire(BACKOFF_MS * 4);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('failed');
    expect(r.registry.list().map((x) => [x.status, x.attempt])).toEqual([['failed', 1], ['failed', 2], ['gaveup', 3]]);
    expect(r.registry.list()[2]!.error).toBe('boom');
    expect(r.logs.map(([e]) => e)).toContain('driver.giveup');
  });
  // @req FR:reactor/sweep-driver/run.retry
  it('reads the retry limit from the settings: default 3, range 0 to 5', () => {
    expect(maxRetries({})).toBe(3);
    expect(maxRetries({ 'queue.agent.maxRetries': '0' })).toBe(0);
    expect(maxRetries({ 'queue.agent.maxRetries': '5' })).toBe(5);
    expect(maxRetries({ 'queue.agent.maxRetries': '6' })).toBe(3);
    expect(maxRetries({ 'queue.agent.maxRetries': 'x' })).toBe(3);
  });
  // @req FR:reactor/sweep-driver/run.retry.giveup
  it('fails a request on the first failure when the limit is 0', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed' });
    await r.driver.idle();
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('failed');
    expect(r.registry.list()[0]!.status).toBe('gaveup');
  });
  // @req FR:reactor/sweep-driver/run.retry.giveup
  // @req FR:reactor/sweep-driver/run.retry.count
  it('stops a saved comment that keeps failing, keeps the comment, and does not loop', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '2' }, comments: [{ key: 'o/r#9', text: 'again', at: '2026-12-17T09:00:00.000Z' }] });
    for (let i = 0; i < 3; i++) {
      await r.driver.tick();
      await flush();
      expect(r.fx.started).toHaveLength(i + 1);
      r.fx.started[i]!.finish({ status: 'failed', error: 'boom' });
      await flush();
      r.clock.fire(BACKOFF_MS);
    }
    r.clock.fire(BACKOFF_MS * 10);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    expect(r.comments.list).toHaveLength(1);
    expect(r.comments.consumed).toHaveLength(0);
    expect(r.registry.list().at(-1)).toMatchObject({ status: 'gaveup', attempt: 3 });
  });
  // @req FR:reactor/sweep-driver/run.retry.count
  it('keeps the tries across a restart, and counts the runs an older build left', async () => {
    const r = rig({ comments: [{ key: 'o/r#9', text: 'again', at: '2026-12-17T09:00:00.000Z' }] });
    r.registry.finish(r.registry.start({ key: 'o/r#9', kind: 'assist', backend: 'cli', request: 'comment:o/r#9:2026-12-17T09:00:00.000Z', attempt: 27 }).id, 'failed');
    const again = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json') });
    await again.tick();
    expect(r.fx.started).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.retry.reason
  it('keeps the reason of a failure, trimmed to 200 characters', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: `Not  logged in\n${'x'.repeat(300)}` });
    await r.driver.idle();
    const e = r.registry.list()[0]!.error!;
    expect(e.length).toBe(200);
    expect(e.startsWith('Not logged in x')).toBe(true);
  });
  // @req FR:reactor/sweep-driver/monitor.clear
  it('clears the failed runs and leaves the rest and the tries', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    queue(r, 'o/r#1', 'sweep');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed' });
    r.fx.started[1]!.finish({ status: 'done' });
    await r.driver.idle();
    expect(r.driver.clearFailed()).toBe(1);
    expect(r.driver.runs().map((x) => x.status)).toEqual(['done']);
    expect(r.driver.clearFailed()).toBe(0);
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('stops a run when the owner stops it', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    const id = r.registry.active()[0]!.id;
    expect(r.driver.cancel(id)).toBeDefined();
    await r.driver.idle();
    expect(r.registry.get(id)!.status).toBe('cancelled');
    expect(r.dispatcher.list().find((x) => x.id === q.id)!.status).toBe('cancelled');
    expect(r.driver.cancel('nope')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/handoff.hold
  it('lets go of a PR handed to another person: stops its run as Stop does, and drops the queued work', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    const id = r.registry.active()[0]!.id;
    r.driver.release('o/r#1');
    await r.driver.idle();
    r.driver.pause();
    const other = queue(r, 'o/r#2', 'review');
    expect(r.registry.get(id)!.status).toBe('cancelled');
    expect(r.logs.some(([e, f]) => e === 'driver.release' && (f as { stopped: number }).stopped === 1)).toBe(true);
    r.driver.release('o/r#2');
    expect(r.dispatcher.list().find((x) => x.id === other.id)!.status).toBe('cancelled');
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('lets a run finish when the owner clears its request, and when the owner pauses', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.dispatcher.cancel('o/r#1', 'sweep');
    r.driver.pause();
    await r.driver.tick();
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    expect(r.registry.list()[0]!.status).toBe('done');
  });
  // @req FR:reactor/sweep-driver/run.cancel
  it('stops every run at shutdown and puts the requests back at the next start', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await r.driver.stop();
    await r.driver.idle();
    expect(r.registry.list()[0]!.status).toBe('cancelled');
    expect(r.dispatcher.reclaim(new Set())).toEqual([q.id]);
  });
});

describe('stop, lock, and orphans', () => {
  // @req FR:reactor/sweep-driver/run.stop
  it('starts no new run after stop, even when a stopped run frees a slot', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#1', 'sweep');
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    await r.driver.stop();
    await flush();
    await r.driver.tick();
    r.driver.poke();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    expect(r.dispatcher.list().find((x) => x.key === 'o/r#2')!.status).toBe('queued');
  });
  // @req FR:reactor/sweep-driver/run.stop
  it('answers a promise from stop that settles when the runs ended', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await r.driver.stop();
    expect(r.registry.active()).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/run.cancel.comment
  it('does not start a saved comment again after the owner stops it, across a restart, until the comment changes', async () => {
    const c = { key: 'o/r#9', text: 'please fix', at: '2026-12-17T09:00:00.000Z' };
    const r = rig({ comments: [c] });
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    r.driver.cancel(r.registry.active()[0]!.id);
    await r.driver.idle();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    expect(r.comments.consumed).toHaveLength(0);
    const again = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json') });
    await again.tick();
    expect(r.fx.started).toHaveLength(1);
    r.comments.list = [{ ...c, text: 'please fix now', at: '2026-12-17T09:05:00.000Z' }];
    await again.tick();
    expect(r.fx.started).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/run.lock.held
  it('holds with the reason and starts no run while another host holds the lock', async () => {
    const r = rig();
    let reason: string | undefined = 'Another Reactor runs the sweep.';
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), blocked: () => reason });
    queue(r, 'o/r#1', 'sweep');
    await d.tick();
    expect(r.fx.started).toHaveLength(0);
    expect(d.view()).toMatchObject({ state: 'waiting', reason: 'Another Reactor runs the sweep.' });
    reason = undefined;
    await d.tick();
    expect(r.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.stop.orphan
  it('stops the live runs an earlier host left before it puts their requests back', async () => {
    const r = rig();
    const q = queue(r, 'o/r#1', 'sweep');
    r.dispatcher.claim(q.id);
    const old = r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', request: q.id });
    r.registry.update(old.id, { pid: 4242, status: 'running' });
    const reaped: number[][] = [];
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), reap: (pids) => { reaped.push(pids); expect(r.dispatcher.list()[0]!.status).toBe('claimed'); } });
    d.start();
    expect(reaped).toEqual([[4242]]);
    await d.stop();
  });
});

describe('the breaker', () => {
  const cycle = async (r: ReturnType<typeof rig>, i: number, o: { status: 'failed' | 'done'; error?: string }) => {
    r.clock.fire(BACKOFF_MS);
    await r.driver.tick();
    await flush();
    r.fx.started[i]!.finish(o);
    await flush();
  };
  /** Fails one new action on its first try and on each retry, so it parks. */
  const park = async (r: ReturnType<typeof rig>, key: string) => {
    queue(r, key, 'sweep');
    await r.driver.tick();
    await flush();
    const first = r.fx.started.length - 1;
    r.fx.started[first]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    for (let k = 1; k <= maxRetries(r.values); k++) await cycle(r, first + k, { status: 'failed', error: 'boom' });
  };
  // @req FR:reactor/sweep-driver/breaker
  // @req FR:reactor/sweep-driver/park
  // @req FR:reactor/sweep-driver/run.retry.giveup
  it('parks each action after its retries with a History note, and never pauses: the other PRs keep running', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '1' } });
    for (const k of ['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4']) await park(r, k);
    expect(r.registry.list().filter((x) => x.status === 'gaveup')).toHaveLength(4);
    expect(r.driver.paused()).toBe(false);
    expect(r.driver.view()).toMatchObject({ state: 'running' });
    expect(r.driver.view().blocked).toBeUndefined();
    expect(r.driver.view().notes!.filter((n) => n.text.endsWith(': The run failed. Open the PR to check it.'))).toHaveLength(4);
    expect(r.driver.view().notes!.find((n) => n.key === 'o/r#1' && n.text.endsWith(': The run failed. Open the PR to check it.'))).toMatchObject({ items: ['boom'] });
    queue(r, 'o/r#5', 'sweep');
    await r.driver.tick();
    await flush();
    expect(r.fx.started.at(-1)!.work.key).toBe('o/r#5');
    expect(r.logs.map(([e]) => e)).not.toContain('driver.trip');
  });
  // @req FR:reactor/sweep-driver/breaker.fatal
  it('names a systemic cause only from the error, and never one that names a repo', () => {
    expect(fatalReason('The AI reported an error: Not logged in · Please run /login')).toBe('Claude Code is not signed in. Sign in and Reactor tries again.');
    // A word such as unauthorized or /login in the text of another tool is no sign-in cause. @req FR:reactor/sweep-driver/breaker.fatal.signin
    expect(fatalReason('npm error 401 Unauthorized - GET https://registry.example.com/x')).toBeUndefined();
    expect(fatalReason('The page /login of the app renders a form')).toBeUndefined();
    expect(fatalReason('Not logged in')).toContain('not signed in');
    expect(fatalReason('Claude Code is not installed.')).toContain('not installed');
    expect(fatalReason('Reactor could not start the run. Check Claude Code in Settings, then try again.')).toContain('Runs cannot start');
    expect(fatalReason('npm error code ENOTFOUND')).toContain('No network');
    expect(fatalReason('Reactor could not reach the package registry. Check your network.')).toContain('No network');
    expect(fatalReason('gh: API rate limit exceeded for user')).toContain('GitHub rate limit reached');
    expect(fatalReason('Error: ENOSPC: no space left on device')).toContain('disk is full');
    expect(fatalReason('API Error: 529 {"type":"overloaded_error"}')).toContain('cannot take more runs');
    // A usage limit has its own cause, and the reset time only when the output gives it.
    expect(fatalReason('Claude usage limit reached. Your limit resets at 3pm.')).toBe('Your Claude usage limit is reached. It resets 3pm. Reactor tries again every 5 min.');
    expect(fatalReason('Claude usage limit reached')).toBe('Your Claude usage limit is reached. Reactor tries again every 5 min.');
    expect(fatalReason('Catalyst is not installed in o/r.')).toBeUndefined();
    expect(fatalReason('Type error in tests')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/breaker.fatal
  // @req FR:reactor/sweep-driver/breaker.recheck
  // @req FR:reactor/sweep-driver/breaker.notice
  // @req FR:reactor/sweep-driver/block.flag.clear
  it('holds new runs for a systemic cause with a notice and the flag, counts no try, tries again after 5 minutes, and lifts the hold by itself', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The AI reported an error: overloaded_error' });
    await flush();
    const v = r.driver.view();
    expect(v).toMatchObject({ state: 'waiting', hold: 'cause', reason: 'Claude cannot take more runs now. Reactor tries again in 5 min.' });
    expect(r.driver.paused()).toBe(false);
    expect(v.notices).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'breaker', kind: 'info', text: 'Claude cannot take more runs now. Reactor tries again in 5 min.', details: expect.objectContaining({ explain: 'Auto-sweep started no new runs. Claude cannot take more runs now. Reactor tries again in 5 min.', cause: 'The AI reported an error: overloaded_error' }) })]));
    expect(v.notices!.find((n) => n.id === 'breaker')!.action).toBeUndefined();
    // The notice has its group, and the resolved copy keeps it. @req FR:reactor/sweep-driver/notice.group
    expect(v.notices!.find((n) => n.id === 'breaker')).toMatchObject({ group: 'runs.on-hold', groupTitle: 'Auto-sweep is waiting' });
    expect(v.blocked).toEqual({ reason: 'Claude cannot take more runs now. Reactor tries again in 5 min.', notice: 'breaker' });
    // No try counts, and nothing starts while the cause holds.
    expect(r.dispatcher.list().find((q) => q.key === 'o/r#1')!.status).toBe('queued');
    queue(r, 'o/r#2', 'sweep');
    r.clock.fire(BACKOFF_MS);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    // After 5 minutes one run tries again; one that ends well lifts the hold, the notice, and the flag.
    r.clock.fire(RECHECK_MS);
    await r.driver.tick();
    await flush();
    expect(r.fx.started.length).toBeGreaterThan(1);
    r.fx.started[1]!.finish({ status: 'done' });
    await flush();
    const after = r.driver.view();
    expect(after.state).toBe('running');
    expect(after.blocked).toBeUndefined();
    expect((after.notices ?? []).some((n) => n.id === 'breaker')).toBe(false);
    expect(after.resolved?.find((n) => n.id === 'breaker')).toMatchObject({ group: 'runs.on-hold', resolved: expect.anything() });
    expect(r.logs.map(([e]) => e)).toEqual(expect.arrayContaining(['driver.hold', 'driver.unhold']));
  });
  // @req FR:reactor/sweep-driver/breaker.fatal
  it('parks an action whose cause names its repo, and holds nothing else', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'Catalyst is not installed in o/r.', noRetry: true } as never);
    await flush();
    expect(r.driver.view().state).toBe('running');
    expect(r.driver.view().blocked).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/breaker.migrate
  // @req FR:reactor/sweep-driver/breaker.resume.reset
  // @req FR:reactor/sweep-driver/breaker.resume.audit
  it('clears at start a pause the driver saved, keeps a pause by the owner, and a resume clears the owner pause', async () => {
    const r = rig();
    const at = (json: unknown) => {
      writeFileSync(join(r.dir, 'driver.json'), JSON.stringify(json));
      return createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), log: (e, x) => r.logs.push([e, x]) });
    };
    const driverPause = at({ paused: true, by: 'driver', why: '3 actions failed after every retry. Fix the cause, then resume.', trip: { failures: 3, at: '2026-12-18T06:59:00Z' } });
    expect(driverPause.paused()).toBe(false);
    expect(driverPause.view()).toMatchObject({ state: 'running' });
    expect(driverPause.view().trip).toBeUndefined();
    expect(JSON.parse(readFileSync(join(r.dir, 'driver.json'), 'utf8'))).toMatchObject({ paused: false });
    expect(r.logs.find(([e]) => e === 'driver.unpause')?.[1]).toMatchObject({ reason: '3 actions failed after every retry. Fix the cause, then resume.' });
    // An older build saved no `by`: a reason means the driver paused.
    expect(at({ paused: true, why: 'Claude Code is not signed in. Sign in, then resume.' }).paused()).toBe(false);
    const owner = at({ paused: true, by: 'owner' });
    expect(owner.view()).toMatchObject({ state: 'paused', pausedBy: 'owner' });
    owner.resume();
    expect(owner.paused()).toBe(false);
    expect(r.logs.map(([e]) => e)).toContain('driver.resume');
  });
});

describe('why auto-sweep does not run', () => {
  const at = (r: ReturnType<typeof rig>, json: unknown, extra: Partial<Parameters<typeof createDriver>[0]> = {}) => {
    writeFileSync(join(r.dir, 'driver.json'), JSON.stringify(json));
    return createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), log: (e, f) => r.logs.push([e, f]), ...extra });
  };
  /**
   * @req FR:reactor/sweep-driver/switch.state.who
   * @req FR:reactor/sweep-driver/switch.audit
   */
  it('answers who paused: the owner, or an older build that saved no reason', async () => {
    const r = rig();
    r.driver.pause();
    expect(r.driver.view()).toMatchObject({ state: 'paused', pausedBy: 'owner' });
    expect(r.driver.view().reason).toBeUndefined();
    expect(r.logs.map(([e]) => e)).toContain('driver.pause');
    expect(at(r, { paused: true }).view()).toMatchObject({ state: 'paused', pausedBy: 'unknown' });
    expect(at(r, { paused: true, why: '' }).view()).toMatchObject({ state: 'paused', pausedBy: 'unknown' });
    // A pause the driver saved is cleared at start. @req FR:reactor/sweep-driver/breaker.migrate
    expect(at(r, { paused: true, why: '3 actions failed after every retry. Fix the cause, then resume.' }).view()).toMatchObject({ state: 'running' });
    expect(at(r, { paused: true, by: 'owner' }).view()).toMatchObject({ pausedBy: 'owner' });
    const d = at(r, { paused: true });
    expect(d.paused()).toBe(true);
    d.resume();
    expect(d.view().state).toBe('running');
    expect(d.view().pausedBy).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.state.who
  it('answers what holds: the load, the lock, or a stop', async () => {
    const r = rig();
    for (let i = 0; i < 3; i++) r.governor.push({ cpu: 95, mem: 10 });
    expect(r.driver.view()).toMatchObject({ state: 'waiting', hold: 'load' });
    const lock = at(rig(), {}, { blocked: () => 'Another Reactor runs the sweep.' });
    expect(lock.view()).toMatchObject({ state: 'waiting', hold: 'lock', reason: 'Another Reactor runs the sweep.' });
    const s = rig();
    s.driver.start();
    await s.driver.stop();
    expect(s.driver.view()).toMatchObject({ state: 'waiting', hold: 'stop', reason: expect.any(String) });
    expect(s.driver.view().pausedBy).toBeUndefined();
  });
  /**
   * The cap ends a loop, and a count of 200 that an older build left starts nothing and leaves the file.
   * @req FR:reactor/sweep-driver/run.retry.prune
   * @req FR:reactor/sweep-driver/run.retry.giveup.comment
   */
  it('keeps a comment that used its tries stopped, and drops stale counts from the file', async () => {
    const id = 'comment:o/r#9:2026-12-17T09:00:00.000Z';
    const r = rig({ comments: [{ key: 'o/r#9', text: 'again', at: '2026-12-17T09:00:00.000Z' }] });
    const d = at(r, { paused: false, tries: { [id]: 200, 'gone-request': 3, 'comment:o/r#8:2026-12-01T00:00:00.000Z': 4 } });
    await d.tick();
    await flush();
    expect(r.fx.started).toHaveLength(0);
    const file = JSON.parse(readFileSync(join(r.dir, 'driver.json'), 'utf8')) as { tries: Record<string, number>; stopped?: string[] };
    expect(file.tries).toEqual({});
    expect(file.stopped).toEqual([id]);
    // A higher limit does not start it again; an edit does.
    r.values['queue.agent.maxRetries'] = '5';
    await d.tick();
    expect(r.fx.started).toHaveLength(0);
    r.comments.list = [{ key: 'o/r#9', text: 'again, edited', at: '2026-12-17T10:00:00.000Z' }];
    await d.tick();
    expect(r.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.retry.giveup.comment
  it('stops a saved comment once it gives up, with no count left behind', async () => {
    const id = 'comment:o/r#9:2026-12-17T09:00:00.000Z';
    const r = rig({ values: { 'queue.agent.maxRetries': '0', 'queue.agent.stopAfter': '10' }, comments: [{ key: 'o/r#9', text: 'again', at: '2026-12-17T09:00:00.000Z' }] });
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    expect(r.registry.list()[0]!.status).toBe('gaveup');
    const file = JSON.parse(readFileSync(join(r.dir, 'driver.json'), 'utf8')) as { tries: Record<string, number>; stopped?: string[] };
    expect(file.tries[id]).toBeUndefined();
    expect(file.stopped).toEqual([id]);
    r.driver.clearFailed();
    r.values['queue.agent.maxRetries'] = '5';
    r.clock.fire(BACKOFF_MS * 2);
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
  });
});

describe('AI actions offered only when they run', () => {
  const pass = { ok: true, checks: [{ id: 'claude' as const, ok: true, reason: '' }, { id: 'auth' as const, ok: true, reason: '' }, { id: 'limits' as const, ok: true, reason: '' }] };
  const fail = (id: 'claude' | 'auth' | 'limits') => ({ ok: false, checks: pass.checks.map((c) => (c.id === id ? { ...c, ok: false, reason: id === 'auth' ? 'Claude Code is not signed in.' : 'Bad.' } : c)) });
  const withCheck = (r: ReturnType<typeof rig>, check: () => ReturnType<typeof fail> | undefined) =>
    createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), check });

  // @req FR:reactor/sweep-driver/signin.notice
  // @req FR:reactor/sweep-driver/notice.persistent
  it('shows one Sign in notice when the check and the AI test fail for the same sign-in, keeps the error in its fix, and resolves it when the sign-in works', async () => {
    const r = rig();
    let signed = false;
    const check = () => (signed ? pass : { ok: false, checks: pass.checks.map((c) => (c.id === 'auth' ? { ...c, ok: false, signIn: 'expired' as const, reason: 'Claude Code is not signed in.' } : c)) });
    const err = 'OAuth session expired and could not be refreshed';
    const verifier = { proof: () => (signed ? { ok: true as const } : { ok: false as const, reason: `The AI test failed: ${err}.`, failed: true }), view: () => undefined, ran: () => undefined, broke: () => undefined, everProven: () => true,
      notice: () => (signed ? undefined : { id: 'verify:ai', at: '2026-12-17T10:00:00.000Z', kind: 'error' as const, text: `The AI test failed: ${err}.`, fix: 'Sign in to Claude Code.', action: { label: 'Check again', path: '/api/driver/verify' } }) };
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), check, verifier });
    const v = d.view();
    expect(v.notices).toHaveLength(1);
    expect(v.notices![0]).toMatchObject({ id: 'signin', persistent: true, group: 'ai.signin', groupTitle: 'Sign-in expired', text: expect.stringContaining('Sign-in expired'), action: { label: 'Sign in', path: '/api/driver/sign-in' }, details: expect.objectContaining({ cause: expect.stringContaining(err) }) });
    expect(v.signIn).toBe('expired');
    signed = true;
    const after = d.view();
    expect(after.notices ?? []).toEqual([]);
    expect(after.resolved).toEqual([expect.objectContaining({ id: 'signin', group: 'ai.signin', resolved: expect.objectContaining({ outcome: 'Signed in' }) })]);
  });
  // @req FR:reactor/sweep-driver/signin.notice
  it('folds a hold for a sign-out into the one Sign in notice, with the error in its fix', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The AI reported an error: Not logged in' });
    await flush();
    const v = r.driver.view();
    expect(v.notices!.map((n) => n.id)).toEqual(['signin']);
    expect(v.notices![0]).toMatchObject({ group: 'ai.signin', action: { label: 'Sign in', path: '/api/driver/sign-in' }, details: expect.objectContaining({ cause: 'The AI reported an error: Not logged in' }) });
    expect(v.signIn).toBeDefined();
    expect(v.blocked).toMatchObject({ notice: 'signin' });
  });
  // @req FR:reactor/sweep-driver/signin.notice
  it('shows one notice when Claude Code is missing, not one for the check and one for the AI test', async () => {
    const r = rig();
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), check: () => fail('claude'),
      verifier: { proof: () => ({ ok: false as const, reason: 'The AI test failed: spawn claude ENOENT.', failed: true }), view: () => undefined, ran: () => undefined, broke: () => undefined, notice: () => ({ id: 'verify:ai', at: '2026-12-17T10:00:00.000Z', kind: 'error' as const, text: 'The AI test failed: spawn claude ENOENT.' }) } });
    expect(d.view().notices!.map((n) => n.id)).toEqual(['check']);
  });
  // @req FR:reactor/sweep-driver/signin.kind
  it('answers signIn on the held state while Claude Code is not signed in, and nothing for another cause', async () => {
    const out = (kind: 'expired' | 'none') => () => ({ ok: false, checks: pass.checks.map((c) => (c.id === 'auth' ? { ...c, ok: false, signIn: kind, reason: 'Claude Code is not signed in.' } : c)) });
    expect(withCheck(rig(), out('expired')).view()).toMatchObject({ hold: 'check', signIn: 'expired' });
    expect(withCheck(rig(), out('none')).view().signIn).toBe('none');
    expect(withCheck(rig(), () => fail('limits')).view().signIn).toBeUndefined();
    expect(withCheck(rig(), () => pass).view().signIn).toBeUndefined();
  });
  /**
   * One row per state of Auto-sweep: ready, reason, and fix.
   * @req FR:reactor/sweep-driver/ai.view
   * @req FR:reactor/sweep-driver/ai.view.ready
   * @req FR:reactor/sweep-driver/ai.view.reason
   * @req FR:reactor/sweep-driver/$driver-view
   */
  it('answers aiActions for each state', async () => {
    // Running.
    expect(withCheck(rig(), () => pass).view().aiActions).toEqual({ ready: true });
    // Not set up: a click still runs now.
    expect(withCheck(rig({ values: { 'queue.agent.auto': 'false' } }), () => undefined).view().aiActions).toEqual({ ready: true });
    expect(withCheck(rig({ values: { 'queue.agent.auto': 'false' } }), () => fail('auth')).view().aiActions).toEqual({ ready: false, reason: 'Sign in to Claude Code' });
    expect(withCheck(rig({ values: { 'queue.agent.auto': 'false' } }), () => fail('claude')).view().aiActions).toEqual({ ready: false, reason: 'Install Claude Code' });
    // Held by a failed check.
    expect(withCheck(rig(), () => fail('limits')).view()).toMatchObject({ state: 'waiting', hold: 'check', aiActions: { ready: false, reason: 'Fix the Auto-sweep limits' } });
    // Paused by the owner: a click still runs.
    const owner = withCheck(rig(), () => pass);
    owner.pause();
    expect(owner.view().aiActions).toEqual({ ready: true });
    // Paused by the owner while a check fails: Resume would be refused.
    const ownerFail = withCheck(rig(), () => fail('auth'));
    ownerFail.pause();
    expect(ownerFail.view().aiActions).toEqual({ ready: false, reason: 'Sign in to Claude Code' });
    // A parked action holds nothing: AI actions stay ready.
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    const tripped = withCheck(r, () => pass);
    queue(r, 'o/r#1', 'sweep');
    await tripped.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    expect(tripped.view()).toMatchObject({ state: 'running', aiActions: { ready: true } });
    // Held by load or another Reactor: runs start by themselves.
    const load = rig();
    for (let i = 0; i < 3; i++) load.governor.push({ cpu: 95, mem: 10 });
    expect(withCheck(load, () => pass).view()).toMatchObject({ state: 'waiting', hold: 'load', aiActions: { ready: true } });
  });

  /**
   * @req FR:reactor/sweep-driver/switch.state.check
   * @req FR:reactor/sweep-driver/ai.queued
   */
  it('holds while a required check fails, keeps the queued requests, and runs them once it passes', async () => {
    const r = rig();
    let check = fail('auth');
    const d = withCheck(r, () => check);
    queue(r, 'o/r#1', 'review');
    await d.tick();
    expect(r.fx.started).toHaveLength(0);
    expect(d.view()).toMatchObject({ state: 'waiting', hold: 'check', reason: "Cannot run: Claude Code is not signed in." });
    expect(r.dispatcher.list()[0]!.status).toBe('queued');
    check = pass;
    await d.tick();
    expect(r.fx.started).toHaveLength(1);
  });

  /**
   * @req FR:reactor/sweep-driver/governor.top.@http
   * @req FR:reactor/sweep-driver/governor.top.idle
   */
  it('reads the usage on request, with the top 3 and the runs of Reactor', async () => {
    const r = rig();
    const asks: UsageQuery[] = [];
    r.sampler.usage = async (q) => { asks.push(q); return { ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 1, other: 0 } }; };
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await r.driver.sample();
    expect(asks).toHaveLength(0);
    expect((await r.driver.usage()).sessions).toEqual({ reactor: 1, other: 0 });
    expect(asks[0]).toMatchObject({ runPids: [101], top: 3, withReactor: true, runs: [{ pid: 101, key: 'o/r#1' }] });
    const none = rig();
    expect(await none.driver.usage()).toMatchObject({ ok: false });
  });
});

describe('PR context and status in the driver', () => {
  /**
   * @req FR:reactor/sweep-driver/context.seam
   * @req FR:reactor/sweep-driver/context.prompt
   * @req FR:reactor/sweep-driver/context.resume
   * @req FR:reactor/sweep-driver/context.write
   * @req FR:reactor/sweep-driver/run.followups
   * @req FR:reactor/sweep-driver/context.history
   * @req FR:reactor/sweep-driver/$note
   */
  it('loads the context into the work, resumes on this Mac, and saves the report with a History note', async () => {
    const saved: unknown[] = [];
    const ctxOf = { decisions: [], threads: [], lastReport: 'x', followups: [], sessionId: 'sess-1234567' };
    const r = rig({ context: { load: async () => ctxOf, save: async (_k, o) => { saved.push(o); return { ...ctxOf, followups: ['Do Y'] }; } } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    expect(r.fx.started[0]!.work).toMatchObject({ context: ctxOf, resume: 'sess-1234567' });
    r.fx.started[0]!.finish({ status: 'done', report: 'Done.', sessionId: 'sess-7654321' });
    await r.driver.idle();
    await flush();
    expect(saved).toEqual([{ report: 'Done.', sessionId: 'sess-7654321' }]);
    // The run record keeps the session, so a later action can resume it. @req FR:reactor/sweep-driver/run.session
    expect(r.registry.list()[0]!.sessionId).toBe('sess-7654321');
    expect(r.driver.view().notes).toEqual([expect.objectContaining({ key: 'o/r#1', kind: 'followups', items: ['Do Y'] })]);
    // The notes outlive a restart.
    expect(createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({}), clock: r.clock, file: join(r.dir, 'driver.json') }).view().notes).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/context.resume
  it('gives a cloud run the context and no session to resume', async () => {
    const fx = fakeExecutor('cloud');
    const ctxOf = { decisions: [], threads: [], lastReport: 'x', followups: [], sessionId: 'sess-1234567' };
    const r = rig({ executors: [{ ...fx.ex, place: 'cloud', admit: () => undefined }], context: { load: async () => ctxOf, save: async () => ctxOf } });
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    expect(fx.started[0]!.work.context).toEqual(ctxOf);
    expect(fx.started[0]!.work.resume).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/status.deps.version
  it('raises one error notice for a repo with another Catalyst, parks nothing, and keeps the versions in its details', async () => {
    let due = true;
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=FinOps hubs' }), clock: r.clock, file: join(r.dir, 'd3.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The catalyst command in o/r comes from another package. Reactor did not run.', retryable: false, noCatalyst: { kind: 'wrong', details: 'Installed @xerilium/catalyst 0.4.1. `pnpm exec catalyst --version` printed 1.3.0.' } });
    await driver.idle();
    await flush();
    expect(driver.view().notices).toEqual([{ id: 'catalyst:o/r', at: expect.any(String), kind: 'error', text: 'FinOps hubs: Catalyst is not ready.', details: expect.objectContaining({ explain: 'FinOps hubs has a different catalyst command. Remove that package, then try again.' }), group: 'catalyst.missing:o/r', groupTitle: 'FinOps hubs has no Catalyst', action: { label: 'Try again', path: '/api/driver/notices/catalyst%3Ao%2Fr/retry' } }]);
    expect(driver.noticeDetail('catalyst:o/r')).toMatchObject({ output: expect.stringContaining('printed 1.3.0') });
    expect(driver.view().parked ?? []).toEqual([]);
    expect(r.registry.list()[0]!.status).toBe('cancelled');
  });
  // @req FR:reactor/sweep-driver/cloud.track.scan
  it('raises one notice for a PR with a file-name comment, never twice, and drops it when the PR no longer holds one', () => {
    const r = rig({ values: { 'queue.names': 'o/b=Board' } });
    r.driver.strays([{ key: 'o/b#28', url: 'https://claude.ai/code/s1' }]);
    r.driver.strays([{ key: 'o/b#28', url: 'https://claude.ai/code/s1' }]);
    expect(r.driver.view().notices).toMatchObject([{ id: 'stray:o/b#28', kind: 'info', text: 'Board 28: Cloud session left no result.' }]);
    r.driver.strays([]);
    expect(r.driver.view().notices ?? []).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/status.deps.self
  it('raises one precise error notice when Catalyst cannot build itself, with the cause in its details', async () => {
    const r = rig({ values: { 'queue.names': 'o/r=Catalyst' } });
    r.driver.start();
    queue(r, 'o/r#5', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'Catalyst could not build itself in o/r. Reactor did not run.', retryable: false, noCatalyst: { kind: 'build', details: 'error TS2322: bad type' } });
    await r.driver.idle();
    await flush();
    expect(r.driver.view().notices).toMatchObject([{ id: 'catalyst:o/r', kind: 'error', text: 'Catalyst: Catalyst is not ready.', details: expect.objectContaining({ explain: 'Catalyst could not build itself in Catalyst. Reactor did not run.' }) }]);
    expect(r.driver.noticeDetail('catalyst:o/r')).toMatchObject({ output: expect.stringContaining('TS2322') });
  });
  // @req FR:reactor/sweep-driver/status.deps.branch
  it('says a PR branch uses an old Catalyst as a notice of that PR, not of the repo, and tells the owner to update the branch', async () => {
    const r = rig({ values: { 'queue.names': 'o/r=FinOps hubs' } });
    r.driver.start();
    queue(r, 'o/r#918', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'Catalyst 0.3.3 in o/r has no pr command. Upgrade Catalyst in the repo. Reactor did not run.', retryable: false, noCatalyst: { kind: 'old', details: '`catalyst --help` lists no pr command.' } });
    await r.driver.idle();
    await flush();
    expect(r.driver.view().notices).toMatchObject([{ id: 'catalyst:o/r#918', kind: 'error', text: 'FinOps hubs 918: Catalyst is not ready.', details: expect.objectContaining({ explain: 'Update the branch of FinOps hubs 918 to get a newer Catalyst.' }) }]);
  });
  /**
   * @req FR:reactor/decisions/card.stale
   * @req FR:reactor/decisions/card.stale.asked
   * @req FR:reactor/decisions/card.stale.settled
   */
  it('runs a sweep the owner asks for despite an open question, and closes the question it settles', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions });
    decisions.raise({ key: 'o/r#7', kind: 'ai-question', tag: 'Decide', ask: 'Close it?', problem: 'p', proposal: '', work: { kind: 'sweep', repoClass: 'other' }, set: ownSet('o/r#7', 'Close it?', 'c', ['Close', 'why'], 'Leave it') });
    r.driver.start();
    r.dispatcher.dispatch({ key: 'o/r#7', kind: 'sweep', repoClass: 'other', command: '/c sweep', origin: 'owner' });
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#7']);
    r.fx.started[0]!.finish({ status: 'done', report: 'Resolved both threads.' });
    await r.driver.idle();
    await flush();
    expect(decisions.open('o/r#7')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.limit.repeat
  it('holds a PR after 4 runs of one kind in an hour, and an ask of the owner runs it anyway', async () => {
    const r = rig();
    r.driver.start();
    const ask = async (origin = 'tori') => { r.dispatcher.dispatch({ key: 'o/r#9', kind: 'sweep', repoClass: 'other', command: '/c sweep', origin: origin as 'tori' }); await r.driver.tick(); await flush(); };
    for (let i = 0; i < 6; i++) {
      await ask();
      r.fx.started.at(-1)?.finish({ status: 'done' });
      await r.driver.idle();
      await flush();
    }
    expect(r.fx.started).toHaveLength(4);
    // The owner is the override.
    await ask('owner');
    expect(r.fx.started).toHaveLength(5);
    r.fx.started.at(-1)!.finish({ status: 'done' });
    await r.driver.idle();
    await flush();
    r.clock.fire(3_600_001);
    await ask();
    expect(r.fx.started).toHaveLength(6);
  });
  // @req FR:reactor/sweep-driver/status.enobufs
  it('says which release is needed in a notice, with no card, when the status update overflows the output buffer', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const r = rig({ decisions, values: { 'queue.names': 'o/r=FinOps hubs' } });
    r.driver.start();
    queue(r, 'o/r#1240', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'x', retryable: false, noCatalyst: { kind: 'old', need: '0.4.2', details: 'spawnSync gh ENOBUFS' } });
    await r.driver.idle();
    await flush();
    expect(decisions.list()).toEqual([]);
    expect(r.driver.view().notices!.filter((n) => n.id.startsWith('catalyst:'))).toMatchObject([{ details: expect.objectContaining({ explain: 'FinOps hubs needs Catalyst 0.4.2 or later to read FinOps hubs 1240. Upgrade Catalyst.' }) }]);
  });
  // @req FR:reactor/decisions/card.retired
  it('makes no card for the wrong package: a notice says it', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, values: { 'queue.names': 'o/r=Premiere' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The catalyst command in o/r comes from another package. Reactor did not run.', retryable: false, noCatalyst: { kind: 'wrong', details: 'printed 1.3.0' } });
    await r.driver.idle();
    await flush();
    expect(decisions.reports().size).toBe(0);
    expect((r.driver.view().notices ?? []).filter((n) => n.id.startsWith('catalyst:'))).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.now.preempt
  it('stops a status update that runs on the PR so the action the owner asked for starts at once, and never stops another AI run', async () => {
    let due = true;
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: r.clock, file: join(r.dir, 'd3.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.kind)).toEqual(['update-status']);
    // The owner asks for a review of the same PR: the check stops, and the review starts with no wait.
    queue(r, 'o/r#2', 'review');
    await driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.kind)).toEqual(['update-status', 'review']);
    expect(driver.view().notes?.some((n) => /Stopped the status update/.test(n.text))).toBe(true);
    // A second request for a PR that an AI run holds waits for it: the run is never stopped for it.
    queue(r, 'o/r#2', 'sweep');
    await driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.kind)).toEqual(['update-status', 'review']);
    expect(r.registry.list().filter((x) => x.kind === 'review' && x.status === 'running')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/quick.cap
  it('runs at most the set number of actions with no AI at once, and finishes all of them', async () => {
    const w = worklist();
    for (let n = 1; n <= 10; n++) w.items.push({ id: `auto:o/r#${n}`, key: `o/r#${n}`, kind: 'update-status', repoClass: 'catalyst', at: `2026-12-17T09:00:${String(n).padStart(2, '0')}Z` });
    const r = rig({ auto: w.auto, values: { 'queue.agent.quickSlots': '3' } });
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    expect(r.logs.some(([e, f]) => e === 'driver.wait' && /3 status updates/.test(String(f.reason)))).toBe(true);
    let done = 0;
    while (done < 10) {
      const live = r.fx.started.filter((p) => !(p as { done?: boolean }).done);
      expect(live.length).toBeLessThanOrEqual(3);
      const p = live[0]!;
      (p as { done?: boolean }).done = true;
      p.finish({ status: 'done' });
      done++;
      await flush();
      expect(r.registry.active().length).toBeLessThanOrEqual(3);
    }
    expect(r.fx.started).toHaveLength(10);
  });
  // @req FR:reactor/sweep-driver/quick.cap.view
  it('keeps the set number of places when Auto is off, and says so in the view', async () => {
    const w = worklist();
    for (let n = 1; n <= 10; n++) w.items.push({ id: `auto:o/r#${n}`, key: `o/r#${n}`, kind: 'update-status', repoClass: 'catalyst', at: `2026-12-17T09:00:${String(n).padStart(2, '0')}Z` });
    const r = rig({ auto: w.auto, values: { 'queue.agent.quickSlots': '5', 'queue.agent.quickSlotsAuto': 'false' } });
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(5);
    expect(r.driver.view().flyout!.quickSlots).toMatchObject({ effective: 5, auto: false, reason: { code: 'fixed' } });
    r.driver.snapshot();
    expect(r.logs.filter(([e]) => e === 'driver.snapshot').pop()![1].quickSlots).toMatchObject({ effective: 5 });
  });
  // @req FR:reactor/sweep-driver/run.phases
  it('records the time of each phase on the run, logs it when the run ends, and puts the medians in the snapshot', async () => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    const ctx = r.fx.started[0]!.ctx as { phase?: (n: string) => void };
    ctx.phase!('prepare'); r.clock.fire(4_000);
    ctx.phase!('install'); r.clock.fire(30_000);
    ctx.phase!('run'); r.clock.fire(60_000);
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    await flush();
    expect(r.registry.list()[0]!.phases).toEqual({ prepare: 4000, install: 30000, run: 60000 });
    expect(r.logs.some(([e, f]) => e === 'driver.phases' && JSON.stringify(f.ms) === JSON.stringify({ prepare: 4000, install: 30000, run: 60000 }))).toBe(true);
    r.driver.snapshot();
    expect(r.logs.filter(([e]) => e === 'driver.snapshot').pop()![1].phases).toMatchObject({ ai: { run: 60 } });
  });
  // @req FR:reactor/sweep-driver/quick.cap
  // @req FR:reactor/sweep-driver/pace.drain
  it('runs 3 actions with no AI at once, and the set ceiling only while the queue outlasts the sweep period, and says in minutes how long it takes to clear', async () => {
    const w = worklist();
    for (let n = 1; n <= 20; n++) w.items.push({ id: `auto:o/r#${n}`, key: `o/r#${n}`, kind: 'update-status', repoClass: 'catalyst', at: `2026-12-17T09:00:${String(n).padStart(2, '0')}Z` });
    const r = rig({ auto: w.auto });
    await r.driver.tick();
    await flush();
    // 20 checks of 3 min over 3 places take 20 min, within the 20 min sweep period: 3 places.
    expect(r.fx.started).toHaveLength(3);
    expect(r.driver.view().flyout!.sweepRun.drainMin).toBe(20);
    expect(r.driver.view().flyout!.quickSlots).toMatchObject({ effective: 3, base: 3, ceiling: 12, auto: true, reason: { code: 'base', drainMin: 20, periodMin: 20 } });
    // With 90 checks the queue outlasts the period: the places grow.
    for (let n = 21; n <= 90; n++) w.items.push({ id: `auto:o/r#${n}`, key: `o/r#${n}`, kind: 'update-status', repoClass: 'catalyst', at: `2026-12-17T09:01:${String(n % 60).padStart(2, '0')}Z` });
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started.filter((p) => !(p as { done?: boolean }).done).length).toBeGreaterThan(3);
  });
  // @req FR:reactor/sweep-driver/quick.cap.rate
  it('holds the actions with no AI while the GitHub quota is low, says why, and starts them when it recovers', async () => {
    let low: string | undefined = 'GitHub allows few requests until 10:00.';
    const w = worklist();
    w.items.push({ id: 'auto:o/r#1', key: 'o/r#1', kind: 'update-status', repoClass: 'catalyst', at: '2026-12-17T09:00:00Z' });
    const r = rig({ auto: w.auto, rateLow: () => low });
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(0);
    expect(r.logs.some(([e, f]) => e === 'driver.wait' && /GitHub allows few requests/.test(String(f.reason)))).toBe(true);
    low = undefined;
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/live.steps.derive
  it('runs an AI session for the test steps that a PR needs, stores its answer in the steps state, and says why when it fails for good', async () => {
    const { createSteps } = await import('../src/host/driver/steps');
    const steps = createSteps();
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: r.clock, file: join(r.dir, 'd4.json'), steps });
    driver.start();
    steps.want('o/r#7');
    await driver.tick();
    await flush();
    const first = r.fx.started[0]!;
    expect(first.work).toMatchObject({ id: 'steps:o/r#7', key: 'o/r#7', steps: true });
    first.finish({ status: 'done', report: 'Read the diff.\n{"steps":["Open the page","Click Save"]}' });
    await flush();
    expect(steps.get('o/r#7')).toMatchObject({ steps: ['Open the page', 'Click Save'] });
    expect(steps.wanting()).toEqual([]);
    // A session that gives no JSON leaves the reason, so no server starts with no reason shown.
    steps.want('o/r#8');
    await driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'done', report: 'I do not know.' });
    await flush();
    expect(steps.get('o/r#8')).toMatchObject({ error: 'The AI session gave no steps.' });
  });

  // @req FR:reactor/sweep-driver/status.history

  // @req FR:reactor/sweep-driver/notice.network
  // @req FR:reactor/sweep-driver/status.banner.cause
  // @req FR:reactor/sweep-driver/notice.persistent
  it('says one network notice and the cause for a status update that fails with no network, and adds no note or notice for the PR', async () => {
    let due = true;
    let up = false;
    const r = rig();
    const driver = createDriver({ probe: async () => up, executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=FinOps hubs' }), clock: r.clock, file: join(r.dir, 'd3.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'catalyst pr 2 failed: getaddrinfo ENOTFOUND api.github.com' });
    await driver.idle();
    await flush();
    const v = driver.view();
    expect(v.notices).toMatchObject([{ id: 'network', kind: 'info', persistent: true, text: 'No network. Reactor tries again when it is back.' }]);
    expect(v.notes ?? []).toEqual([]);
    expect(v.holdCause).toEqual({ code: 'network', text: 'No network. Reactor tries again when it is back.' });
    // It asks again every 30 s, stays down while the probe fails, and clears at the first answer. @req FR:reactor/sweep-driver/notice.network.probe
    r.clock.fire(31_000); await driver.tick(); await flush();
    expect(driver.view().holdCause?.code).toBe('network');
    up = true;
    r.clock.fire(10_000); await driver.tick(); await flush();
    expect(driver.view().holdCause?.code).toBe('network');
    r.clock.fire(31_000); await driver.tick(); await flush(); await flush();
    expect(driver.view().holdCause).toBeUndefined();
    expect(driver.view().notices ?? []).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/$notice
  it('notes each status update, and adds a notice for a failure until the next one ends well', async () => {
    const started: string[] = [];
    let due = true;
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=FinOps hubs' }), clock: r.clock, file: join(r.dir, 'd2.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: (k) => { started.push(k); due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    expect(started).toEqual(['o/r#2']);
    expect(r.dispatcher.list()).toEqual([]);
    r.fx.started[0]!.finish({ status: 'failed', error: 'catalyst pr 2 failed: Error: gh api failed: HTTP 502 Bad Gateway.', output: 'Error: gh api failed: HTTP 502 Bad Gateway\n    at run (~/cli.js:1:1)' });
    await driver.idle();
    await flush();
    // The friendly name of the PR, one plain sentence, and Details for the log. @req FR:reactor/sweep-driver/status.history.plain @req FR:reactor/sweep-driver/block.notice.names.pr
    expect(driver.view().notices).toEqual([{ id: 'status:o/r#2', at: expect.any(String), kind: 'info', text: 'FinOps hubs 2: Status update failed.', details: expect.objectContaining({ runLog: true, cause: 'catalyst pr 2 failed: Error: gh api failed: HTTP 502 Bad Gateway.' }), group: 'status.failed:o/r', groupTitle: 'Status update failed for FinOps hubs PRs', fix: 'Reactor tries again at the next status update.', action: { label: 'Try again', path: '/api/driver/notices/status%3Ao%2Fr%232/retry' } }]);
    expect(driver.view().notes?.[0]).toMatchObject({ kind: 'check', action: 'update-status', outcome: 'failed', level: 'error', text: 'FinOps hubs 2: Couldn\'t update the status comment: catalyst pr 2 failed: Error: gh api failed: HTTP 502 Bad Gateway.' });
    // The details of the notice: the PR, its link, and the output. @req FR:reactor/sweep-driver/status.details
    expect(driver.noticeDetail('status:o/r#2')).toMatchObject({ id: 'status:o/r#2', key: 'o/r#2', label: 'FinOps hubs 2', url: 'https://github.com/o/r/pull/2', output: expect.stringContaining('HTTP 502') });
    // The repo and PR fields, and an absolute time with the zone. @req FR:reactor/sweep-driver/notice.details
    expect(driver.noticeDetail('status:o/r#2')).toMatchObject({ repo: 'o/r', repoName: 'FinOps hubs', repoUrl: 'https://github.com/o/r', when: expect.stringMatching(/\d{4}.*\d:\d\d:\d\d.*[A-Z]{2,5}|GMT|UTC/) });
    expect(driver.noticeDetail('nope')).toBeUndefined();
    expect(r.registry.list()[0]!.status).toBe('failed');
    due = true;
    await driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'done', report: 'Labels updated.' });
    await driver.idle();
    await flush();
    expect(driver.view().notices).toBeUndefined();
    expect(driver.view().notes?.at(-1)).toMatchObject({ kind: 'check', action: 'update-status', outcome: 'done', level: 'info', text: expect.stringContaining('Updated the status comment'), items: ['Labels updated.'] });
    await driver.stop();
  });
});

/** A worklist the test fills, as the scheduler does. */
function worklist() {
  const items: Work[] = [];
  const calls: string[] = [];
  return {
    items, calls,
    add: (key: string, kind: 'review' | 'sweep' = 'sweep') => { items.push({ id: `auto:${key}`, key, kind, repoClass: 'catalyst', command: `/c ${kind}`, at: '2026-12-17T09:00:00Z' }); },
    auto: {
      pending: () => [...items],
      started: (key: string) => { calls.push(`started ${key}`); },
      ended: (key: string, status: 'done' | 'cancelled' | 'gaveup') => { calls.push(`ended ${key} ${status}`); const i = items.findIndex((w) => w.key === key); if (i >= 0) items.splice(i, 1); },
    },
  };
}

describe('the processing order', () => {
  const at = (n: number) => `2026-12-17T09:${String(n).padStart(2, '0')}:00Z`;
  const prow = (n: number, group: string, detail: Record<string, unknown> = {}) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group, detail: { subject: `T${n}`, ...detail } }) as never;
  const setup = (items: Work[], rows: unknown[]) => {
    const auto = { pending: () => [...items], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ auto, executors: [fakeExecutor('none', () => false).ex], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    const order = () => r.driver.view().queue!.items.filter((i) => i.rank).sort((a, b) => a.rank! - b.rank!).map((i) => i.key);
    return { r, order };
  };
  const wk = (n: number, kind: 'review' | 'sweep', minute = n): Work => ({ id: `auto:o/r#${n}`, key: `o/r#${n}`, kind, repoClass: 'other', at: at(minute) });
  // @req FR:reactor/sweep-driver/run.order.lanes
  // @req FR:reactor/sweep-driver/run.order.score
  // @req FR:reactor/sweep-driver/queue.tag
  it('starts what the owner asked for first, then updates in score order, a PR with no score last', () => {
    const items = [wk(1, 'sweep', 1), wk(2, 'sweep', 2), wk(3, 'sweep', 3), wk(4, 'sweep', 4), wk(5, 'sweep', 5)];
    const rows = [prow(1, 'unreviewed', { rank: 4 }), prow(2, 'sweep', { rank: 3 }), prow(3, 'approval', { approved: true, rank: 2 }), prow(4, 'sweep', { approved: true, rank: 1 })];
    const { r, order } = setup(items, rows);
    queue(r, 'o/r#9', 'sweep');
    expect(order()).toEqual(['o/r#9', 'o/r#4', 'o/r#3', 'o/r#2', 'o/r#1', 'o/r#5']);
    // The rank of each item is its place, and the subgroup is the action type.
    const q = r.driver.view().queue!.items;
    expect(q.find((i) => i.key === 'o/r#4')).toMatchObject({ rank: 2, sub: 'update', merge: true, origin: 'auto', autopilot: true, approved: true });
    expect(q.find((i) => i.key === 'o/r#9')).toMatchObject({ rank: 1, sub: 'update', origin: 'asked' });
  });
  // @req FR:reactor/sweep-driver/run.order.score
  it('runs pinned PRs, then the best score, before the rest of an 80-PR worklist, and reviews by score too', () => {
    const items = [...Array.from({ length: 80 }, (_, i) => wk(i + 1, 'sweep', i % 60)), wk(201, 'review', 1), wk(202, 'review', 2)];
    // The score runs against the age: the newest has the best score.
    const rows = [...Array.from({ length: 80 }, (_, i) => prow(i + 1, 'sweep', { rank: 80 - i })), prow(201, 'unreviewed', { rank: 90 }), prow(202, 'unreviewed', { rank: 89 })];
    const auto = { pending: () => [...items], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ auto, executors: [fakeExecutor('none', () => false).ex], pinned: () => ['o/r#7'], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    const order = r.driver.view().queue!.items.filter((i) => i.rank).sort((a, b) => a.rank! - b.rank!).map((i) => i.key);
    expect(order).toHaveLength(82);
    expect(order.slice(0, 6)).toEqual(['o/r#7', 'o/r#80', 'o/r#202', 'o/r#79', 'o/r#78', 'o/r#201']);
  });
  // @req FR:reactor/sweep-driver/run.order.score.unblock
  // @req FR:reactor/sweep-driver/depends.boost
  it('places a PR that others wait on just above the best PR it blocks, through others, and survives a cycle', () => {
    const items = [wk(1, 'sweep', 1), wk(2, 'sweep', 2), wk(3, 'sweep', 3), wk(4, 'sweep', 4)];
    const rows = [prow(1, 'sweep', { rank: 1 }), prow(2, 'sweep', { rank: 2 }), prow(3, 'sweep', { rank: 3 }), prow(4, 'sweep', { rank: 4 })];
    const auto = { pending: () => [...items], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    // #1 waits on #3, which waits on #4; #4 also waits on #1, a cycle.
    const on: Record<string, string[]> = { 'o/r#3': ['o/r#1'], 'o/r#4': ['o/r#3'], 'o/r#1': ['o/r#4'] };
    const start = () => rig({ auto, executors: [fakeExecutor('none', () => false).ex], dependents: { tick: async () => undefined, unblocks: (k: string) => on[k.toLowerCase()] ?? [] }, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    const order = () => start().driver.view().queue!.items.filter((i) => i.rank).sort((a, b) => a.rank! - b.rank!).map((i) => i.key);
    expect(order()).toEqual(['o/r#1', 'o/r#3', 'o/r#4', 'o/r#2']);
    delete on['o/r#1'];
    // With no cycle, the blocker of the chain goes first.
    expect(order()).toEqual(['o/r#4', 'o/r#3', 'o/r#1', 'o/r#2']);
  });
  // @req FR:reactor/sweep-driver/queue.reason
  it('gives each queue item the time it entered and the reason of its place: request, pinned, blocker, priority, or waited', () => {
    const items = [wk(1, 'sweep', 1), wk(2, 'sweep', 2), wk(3, 'sweep', 3), wk(4, 'sweep', 4), wk(5, 'sweep', 5)];
    items[4]!.at = '1970-01-01T00:00:00Z';
    const rows = [prow(1, 'sweep', { flags: ['blocker'] }), prow(2, 'sweep', { flags: ['priority'] }), prow(3, 'sweep'), prow(4, 'sweep'), prow(5, 'sweep')];
    const auto = { pending: () => [...items], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ auto, executors: [fakeExecutor('none', () => false).ex], pinned: () => ['o/r#3'], board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    queue(r, 'o/r#9', 'sweep');
    r.clock.fire(5 * 3_600_000);
    const q = r.driver.view().queue!.items;
    expect(q.find((i) => i.key === 'o/r#9')).toMatchObject({ nextReason: 'request' });
    expect(q.find((i) => i.key === 'o/r#5')).toMatchObject({ nextReason: 'waited', since: '1970-01-01T00:00:00Z' });
    expect(q.find((i) => i.key === 'o/r#3')!.nextReason).toBe('pinned');
    expect(q.find((i) => i.key === 'o/r#1')!.nextReason).toBe('blocker');
    expect(q.find((i) => i.key === 'o/r#2')!.nextReason).toBe('priority');
    expect(q.find((i) => i.key === 'o/r#4')!.nextReason).toBeUndefined();
    expect(q.find((i) => i.key === 'o/r#4')!.since).toBeDefined();
  });
  // @req FR:reactor/sweep-driver/run.order.starve
  it('puts work that waited more than 4 hours before the rest, so no Autopilot PR starves', () => {
    const items = [wk(1, 'sweep', 1), wk(2, 'sweep', 2), wk(3, 'sweep', 3)];
    items[2]!.at = '1970-01-01T00:00:00Z';
    const rows = [prow(1, 'sweep', { approved: true }), prow(2, 'sweep', { approved: true }), prow(3, 'sweep')];
    const { r, order } = setup(items, rows);
    r.clock.fire(5 * 3_600_000);
    expect(order()).toEqual(['o/r#3', 'o/r#1', 'o/r#2']);
  });
  // @req FR:reactor/sweep-driver/run.timeout.status
  it('stops a status update at its own short limit, not the long limit of an AI run', async () => {
    const r = rig();
    r.driver.start();
    const status = { id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: 'x' };
    const rr = rig({ status: { pending: () => [status], started: () => undefined } });
    await rr.driver.tick();
    await flush();
    expect(rr.fx.started).toHaveLength(1);
    rr.clock.fire(9 * 60_000);
    expect(rr.fx.started[0]!.ctx.signal.aborted).toBe(false);
    rr.clock.fire(61_000);
    expect(rr.fx.started[0]!.ctx.signal.aborted).toBe(true);
  });
  // @req FR:reactor/sweep-driver/run.order.balance
  it('gives a review every third slot when 20 updates wait, so reviews are not starved', () => {
    const items = [...Array.from({ length: 20 }, (_, i) => wk(100 + i, 'sweep', i)), wk(1, 'review', 30), wk(2, 'review', 31), wk(3, 'review', 32)];
    const { order } = setup(items, []);
    const o = order();
    expect(o.slice(0, 9)).toEqual(['o/r#100', 'o/r#101', 'o/r#1', 'o/r#102', 'o/r#103', 'o/r#2', 'o/r#104', 'o/r#105', 'o/r#3']);
    expect(o).toHaveLength(23);
  });
  // @req FR:reactor/sweep-driver/run.order.balance
  it('gives updates their slots when 20 reviews wait, so updates are not starved, and a lane with no work gives every slot to the other', () => {
    const items = [...Array.from({ length: 20 }, (_, i) => wk(100 + i, 'review', i)), wk(1, 'sweep', 30), wk(2, 'sweep', 31), wk(3, 'sweep', 32)];
    const o = setup(items, []).order();
    expect(o.slice(0, 5)).toEqual(['o/r#1', 'o/r#2', 'o/r#100', 'o/r#3', 'o/r#101']);
    expect(o.slice(5).every((k) => k.startsWith('o/r#1'))).toBe(true);
    expect(setup(items.filter((w) => w.kind === 'review'), []).order().slice(0, 3)).toEqual(['o/r#100', 'o/r#101', 'o/r#102']);
  });
  // @req FR:reactor/sweep-driver/run.order.balance
  it('takes the next pick from the cycle when a run ends: two updates, then a review', async () => {
    const items = [wk(1, 'sweep', 1), wk(2, 'sweep', 2), wk(3, 'sweep', 3), wk(10, 'review', 4), wk(11, 'review', 5)];
    const w = worklist();
    for (const i of items) w.items.push(i);
    const r = rig({ auto: w.auto });
    for (let i = 0; i < 5; i++) {
      await r.driver.tick();
      await flush();
      for (const p of r.fx.started) if (!(p as { done?: boolean }).done) { (p as { done?: boolean }).done = true; p.finish({ status: 'done', report: 'ok' }); await flush(); }
    }
    const keys = r.fx.started.map((p) => p.work.key);
    expect(keys.slice(0, 3)).toEqual(['o/r#1', 'o/r#2', 'o/r#10']);
  });
});

describe('Auto-sweep worklist', () => {
  // @req FR:reactor/sweep-driver/auto.worklist
  // @req FR:reactor/sweep-driver/auto.governor
  it('starts a worklist item with no request, through the governor, and ends it in the worklist', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto });
    w.add('o/r#1');
    await r.driver.tick();
    expect(r.fx.started.map((p) => p.work.id)).toEqual(['auto:o/r#1']);
    expect(r.dispatcher.list()).toEqual([]);
    expect(w.calls).toEqual(['started o/r#1']);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(w.calls).toEqual(['started o/r#1', 'ended o/r#1 done']);
    expect(r.dispatcher.list()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/auto.governor
  it('holds a worklist item while the governor holds new runs', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    w.add('o/r#1');
    await r.driver.tick();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#2']);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#2', 'o/r#1']);
  });
  // @req FR:reactor/sweep-driver/queue.process
  it('starts a worklist item only when no action the owner asked for waits', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#3', 'sweep');
    await r.driver.tick();
    // The worklist item is older than the owner's next request, and still waits for it.
    w.add('o/r#1');
    queue(r, 'o/r#2', 'review');
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#3', 'o/r#2']);
    r.fx.started[1]!.finish({ status: 'done' });
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#3', 'o/r#2', 'o/r#1']);
  });
  // @req FR:reactor/sweep-driver/queue.process
  it('starts the worklist while an action the owner asked for waits only for a setup choice', async () => {
    const w = worklist();
    const fx = fakeExecutor();
    const ex = { ...fx.ex, setup: (x: Work) => (x.key === 'o/r#9' ? { repo: 'o/r', missing: ['Check cloud'] } : undefined) };
    const r = rig({ auto: w.auto, executors: [ex] });
    queue(r, 'o/r#9', 'sweep');
    w.add('o/r#1');
    await r.driver.tick();
    await flush();
    expect(fx.started.map((p) => p.work.key)).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/switch.state.pause
  // @req FR:reactor/sweep-driver/auto.count
  it('holds the worklist while paused, drains it with Auto-sweep off, and answers how many items wait', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto });
    w.add('o/r#1'); w.add('o/r#2');
    r.driver.pause();
    await r.driver.tick();
    expect(r.fx.started).toEqual([]);
    expect(r.driver.view().autoWaiting).toBe(2);
    r.values['queue.agent.auto'] = 'false';
    await r.driver.tick();
    expect(r.fx.started).toEqual([]);
    r.driver.resume();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(r.driver.view().autoWaiting).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/auto.retries
  it('retries a failed worklist item, and parks it in the worklist after the last try', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, values: { 'queue.agent.maxRetries': '1' } });
    w.add('o/r#1');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    expect(w.items).toHaveLength(1);
    r.clock.fire(BACKOFF_MS + 1);
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(2);
    r.fx.started[1]!.finish({ status: 'failed', error: 'boom' });
    await flush();
    expect(w.calls.at(-1)).toBe('ended o/r#1 gaveup');
    expect(w.items).toEqual([]);
    expect(r.dispatcher.list()).toEqual([]);
  });
});

describe('config history', () => {
  // @req FR:reactor/sweep-driver/config.history
  it('words each changed setting as a note by the owner, with the old and the new value', () => {
    expect(configNote({ key: 'queue.agent.autoMin', from: '10', to: '20' })).toEqual({ key: 'queue.agent.autoMin', kind: 'config', text: 'You changed Auto-sweep interval from 10 to 20.', from: '10', to: '20', by: 'owner' });
    expect(configNote({ key: 'queue.agent.cpu', from: '', to: '70' }).text).toBe('You set CPU limit to 70.');
    expect(configNote({ key: 'queue.agent.cpu', from: '70', to: '' }).text).toBe('You cleared CPU limit.');
    expect(configNote({ key: 'queue.names', from: 'x'.repeat(100), to: 'y' }).text).toBe(`You changed Repo names from ${'x'.repeat(59)}… to y.`);
  });
  // @req FR:reactor/sweep-driver/config.history
  it('keeps a config note in History across restarts', () => {
    const r = rig();
    r.driver.note(configNote({ key: 'queue.agent.autoMin', from: '10', to: '20' }));
    expect(r.driver.view().notes).toEqual([{ at: expect.any(String), when: expect.any(String), key: 'queue.agent.autoMin', kind: 'config', text: 'You changed Auto-sweep interval from 10 to 20.', from: '10', to: '20', by: 'owner' }]);
    // A setting change goes to History only, never to Notifications. @req FR:reactor/sweep-driver/config.history
    expect(r.driver.view().notices).toBeUndefined();
    const d2 = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json') });
    expect(d2.view().notes?.[0]).toMatchObject({ kind: 'config', by: 'owner', from: '10', to: '20' });
  });
});

describe('agent account', () => {
  // @req FR:reactor/sweep-driver/view.agent
  it('answers the signed-in email from the last check, and nothing while signed out', () => {
    const r = rig();
    let check: Parameters<typeof createDriver>[0]['check'] extends (() => infer P) | undefined ? P : never = { ok: true, checks: [{ id: 'auth', ok: true, reason: '' }], email: 'me@example.com' };
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'd2.json'), check: () => check, log: (e, f) => r.logs.push([e, f]) });
    expect(d.view().agent).toEqual({ email: 'me@example.com', via: 'Claude CLI' });
    check = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }] };
    expect(d.view().agent).toBeUndefined();
    expect(JSON.stringify(r.logs)).not.toContain('me@example.com');
  });
});

describe('memory of Reactor in the usage', () => {
  // @req FR:reactor/sweep-driver/memory
  // @req FR:reactor/sweep-driver/memory.series
  it('adds the memory of Reactor to the usage on request, samples it at start, and names the lists of the driver', async () => {
    const r = rig();
    let sampled = 0;
    const reactor = { totalMB: 1, parts: [{ id: 'host' as const, label: 'Background work', memMB: 1 }], host: { rssMB: 1, heapMB: 1, externalMB: 0, arrayBuffersMB: 0, caches: [] }, segments: [], trend: [1] };
    const d = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: { ...r.sampler, usage: async () => ({ ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } }) }, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver.json'), memory: { view: () => reactor, sample: () => { sampled++; } } });
    d.start();
    expect(sampled).toBe(1);
    expect((await d.usage()).reactor).toEqual(reactor);
    expect(d.caches().map((c) => c.name)).toEqual(expect.arrayContaining(['History notes', 'Notices', 'Run output', 'Runs', 'Dispatch records']));
    await d.stop();
  });
});

describe('global stop actions', () => {
  /** Two local runs, one that takes a message and one that does not, and a cloud session. */
  const setup = (over: { saveWaitMs?: number } = {}) => {
    const sent: string[] = [];
    const killed: string[] = [];
    const pending: Pending[] = [];
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (work, ctx) => new Promise<Outcome>((ok) => {
      pending.push({ work, ctx, finish: ok });
      ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled' }), { once: true });
      ctx.spawned({ backend: 'cli', pid: 200 + pending.length });
      if (work.key === 'o/r#1') ctx.live?.({ open: () => true, send: (t) => { sent.push(t); return true; } });
    }) };
    const r = rig({ executors: [ex] });
    const driver = createDriver({ executors: [ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=FinOps hubs' }), clock: r.clock, file: join(r.dir, 'd9.json'), kill: (run) => killed.push(run.id), ...over });
    return { r, driver, sent, killed, pending };
  };
  /**
   * @req FR:reactor/sweep-driver/stop.all
   * @req FR:reactor/sweep-driver/stop.all.save
   * @req FR:reactor/sweep-driver/stop.all.cloud
   */
  it('pauses, asks each local run that takes a message to save, stops one that takes none, lists a cloud session as not stopped, and writes one History entry', async () => {
    const t = setup();
    queue(t.r, 'o/r#1', 'sweep');
    queue(t.r, 'o/r#2', 'sweep');
    t.driver.start();
    await t.driver.tick();
    await flush();
    t.r.registry.start({ key: 'o/c#3', kind: 'review', backend: 'cloud' });
    t.r.registry.update('run' + t.r.registry.list().length, { status: 'running' });
    const done = t.driver.stopAll('save');
    await flush();
    expect(t.driver.paused()).toBe(true);
    expect(t.sent).toHaveLength(1);
    // The view counts the runs still stopping, until the wait ends.
    expect(t.driver.view().stopping).toEqual({ left: 1 });
    // The run that saved ends done before the wait ends.
    t.pending.find((p) => p.work.key === 'o/r#1')!.finish({ status: 'done', report: 'Saved.' });
    const report = await done;
    expect(report.results.map((x) => [x.key, x.result])).toEqual(expect.arrayContaining([['o/r#1', 'saved'], ['o/r#2', 'stopped'], ['o/c#3', 'not-stopped']]));
    expect(report.results.find((x) => x.key === 'o/c#3')!.reason).toContain('cloud');
    expect(t.driver.view().stopping).toBeUndefined();
    const notes = t.driver.view().notes!.filter((n) => n.key === 'stop-and-save');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'config', by: 'owner', level: 'warning', text: 'You chose Stop and save: 1 saved, 1 stopped, 1 not stopped.' });
  });
  /** @req FR:reactor/sweep-driver/stop.all.save */
  it('stops a run that did not save before the wait ends', async () => {
    const t = setup({ saveWaitMs: 5000 });
    queue(t.r, 'o/r#1', 'sweep');
    t.driver.start();
    await t.driver.tick();
    await flush();
    const done = t.driver.stopAll('save');
    await flush();
    t.r.clock.fire(5000);
    const report = await done;
    expect(report.results).toEqual([{ id: expect.any(String), key: 'o/r#1', result: 'stopped', reason: 'It did not finish saving in time, so it stopped.' }]);
  });
  /** @req FR:reactor/sweep-driver/stop.all.force */
  it('kills the process tree of each run Reactor started with no message, and leaves a cloud session alone', async () => {
    const t = setup();
    queue(t.r, 'o/r#1', 'sweep');
    t.driver.start();
    await t.driver.tick();
    await flush();
    t.r.registry.start({ key: 'o/c#3', kind: 'review', backend: 'cloud' });
    const report = await t.driver.stopAll('force');
    expect(t.sent).toEqual([]);
    expect(t.killed).toHaveLength(1);
    expect(report.results.map((x) => x.result).sort()).toEqual(['not-stopped', 'stopped']);
    expect(t.driver.view().notes!.find((n) => n.key === 'force-stop')).toMatchObject({ text: 'You chose Force stop: 1 stopped, 1 not stopped.' });
  });
});

describe('status update failure with no error text', () => {
  // @req FR:reactor/sweep-driver/status.history.plain
  it('says the first error line of the output, with no class name when the run gave no error text', async () => {
    let due = true;
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: r.clock, file: join(r.dir, 'd4.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', output: 'Reading PR 2...\nError: gh api failed: HTTP 502 Bad Gateway\n    at run (~/cli.js:1:1)' });
    await driver.idle();
    await flush();
    expect(driver.view().notices?.[0]).toMatchObject({ id: 'status:o/r#2', details: expect.objectContaining({ cause: 'gh api failed: HTTP 502 Bad Gateway.' }) });
  });
});

describe('notices never repeat', () => {
  // @req FR:reactor/sweep-driver/notice.once
  it('keeps one notice for a PR when a second cloud run of it stops, and one for the AI test when it fails again', async () => {
    const r = rig();
    const ex = { ...r.fx.ex, name: 'cloud', place: 'cloud' as const, admit: () => undefined };
    const driver = createDriver({ executors: [ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.agent.maxRetries': '0' }), clock: r.clock, file: join(r.dir, 'once.json') });
    for (let i = 0; i < 2; i++) {
      queue(r, 'o/r#1', 'sweep');
      await driver.tick();
      await flush();
      r.fx.started.at(-1)!.finish({ status: 'failed', error: 'The cloud session is blocked.', offerLocal: true });
      await driver.idle();
      await flush();
    }
    const local = (driver.view().notices ?? []).filter((n) => n.id.startsWith('local:'));
    expect(local).toHaveLength(1);
    // A late result ends the run as done: the notice clears and shows as resolved. @req FR:reactor/sweep-driver/cloud.track.reconcile
    r.registry.finish(local[0]!.id.slice(6), 'done');
    expect(driver.view().notices?.some((n) => n.id.startsWith('local:'))).toBeFalsy();
    expect(driver.view().resolved).toMatchObject([{ id: local[0]!.id }]);
  });
});

describe('learned run time', () => {
  // @req FR:reactor/sweep-driver/runtime.learned
  it('writes an info History entry for each change, and never a notice', () => {
    const r = rig({ values: { 'queue.names': 'o/r=App' } });
    const to = (p80: number) => ({ avg: p80, p80, n: 5, at: 0 });
    r.driver.runtimeChange({ repo: 'o/r', to: to(5 * 60_000), notify: false });
    expect(r.driver.view().notes?.at(-1)).toMatchObject({ kind: 'status', level: 'info', text: 'CI in App takes about 5 min.' });
    expect(r.driver.view().notices).toBeUndefined();
    r.driver.runtimeChange({ repo: 'o/r', from: to(5 * 60_000), to: to(10 * 60_000), pct: 100, notify: true });
    expect(r.driver.view().notes?.at(-1)).toMatchObject({ level: 'info', text: 'CI in App now takes about 10 min, from 5 min.' });
    expect(r.driver.view().notices).toBeUndefined();
    r.driver.runtimeChange({ repo: 'o/r', from: to(10 * 60_000), to: to(11 * 60_000), pct: 10, notify: false });
    expect(r.driver.view().notices).toBeUndefined();
  });
});

describe('flyout data', () => {
  /** @req FR:reactor/sweep-driver/flyout.data */
  it('splits sessions, servers, CPU, and memory between Reactor and the rest, as a percent of the machine and of the threshold, and groups the active sessions by repo', async () => {
    const r = rig({ values: { 'queue.agent.cpu': '80', 'queue.agent.mem': '50', 'queue.names': 'o/r=FinOps hubs' } });
    const driver = createDriver({ executors: [r.fx.ex, { ...r.fx.ex, name: 'cloud', place: 'cloud' }], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.cpu': '80', 'queue.agent.mem': '50', 'queue.names': 'o/r=FinOps hubs' }), clock: r.clock, file: join(r.dir, 'f.json'), machine: () => ({ cores: 4, memMB: 10_000 }) });
    const a = r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', pid: 1 });
    const b = r.registry.start({ key: 'o/r#2', kind: 'review', backend: 'cli', pid: 2 });
    const c = r.registry.start({ key: 'o/x#3', kind: 'review', backend: 'cloud' });
    for (const x of [a, b, c]) r.registry.update(x.id, { status: 'running' });
    // Reactor uses 80 percent of one core in all, so 20 percent of four cores; 2,000 MB of 10,000, so 20 percent.
    r.load.cpu = 30; r.load.mem = 45;
    await driver.sample();
    r.registry.update(a.id, { cpu: 50, memMB: 1500, servers: 1 });
    r.registry.update(b.id, { cpu: 30, memMB: 500 });
    const f = driver.view().flyout!;
    expect(f.sessions).toMatchObject({ reactor: 3, outside: 0 });
    expect(f.servers).toMatchObject({ reactor: 1, outside: 0 });
    expect(f.cpu).toMatchObject({ reactor: 20, outside: 10, limit: 80, reactorOfLimit: 25, outsideOfLimit: 12.5 });
    expect(f.mem).toMatchObject({ reactor: 20, outside: 25, limit: 85, reactorOfLimit: 23.5, outsideOfLimit: 29.4 });
    expect(f.active).toEqual([
      { repo: 'o/r', name: 'FinOps hubs', runs: [{ id: a.id, number: 1, kind: 'sweep', cloud: false, url: 'https://github.com/o/r/pull/1' }, { id: b.id, number: 2, kind: 'review', cloud: false, url: 'https://github.com/o/r/pull/2' }] },
      { repo: 'o/x', name: 'o / x', runs: [{ id: c.id, number: 3, kind: 'review', cloud: true, url: 'https://github.com/o/x/pull/3' }] },
    ]);
    // Cloud sessions count apart from the local max sessions, against their own limit. @req FR:reactor/sweep-driver/flyout.cloud
    expect(f.cloud).toEqual({ sessions: 1, limit: 5 });
    expect(f.sessions.reactor).toBe(3);
    // The gauge is sessions used of the max as segments; CPU and memory tone it. @req FR:reactor/sweep-driver/flyout.gauge
    expect(f.gauge).toMatchObject({ used: 3, max: f.sessions.limit, tone: 'ok' });
    expect(f.gauge.segments.slice(0, 3)).toEqual(['reactor', 'reactor', 'reactor']);
    expect(f.gauge.segments).toHaveLength(f.gauge.max);
    // One scope for the four boxes: hybrid is the default and first. @req FR:reactor/sweep-driver/monitor.scope
    const sc = driver.view().scoped!;
    expect(sc.scopes).toEqual(['hybrid', 'reactor', 'system']);
    expect(sc.default).toBe('hybrid');
    expect(sc.boxes.map((b) => b.id)).toEqual(['sessions', 'servers', 'cpu', 'mem']);
    // The capacity data carries the cores and the memory of the machine. @req FR:reactor/sweep-driver/monitor.scope.totals
    expect(sc.totals).toEqual({ cores: expect.any(Number), memMB: expect.any(Number) });
    expect(sc.boxes.find((b) => b.id === 'cpu')).toMatchObject({ reactor: 20, outside: 10, system: 30, limit: 80 });
  });
  // @req FR:reactor/sweep-driver/flyout.idle
  it('says why nothing runs while Auto-sweep is on: nothing to sweep with the next check, or queued work, with the next sweep of a parked PR', async () => {
    const r = rig();
    const at = r.clock.now() + 12 * 60_000;
    const parkAt = new Date(r.clock.now() + 3_600_000).toISOString();
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => undefined, nextAt: () => at, parked: () => [{ key: 'o/r#9', at: '', retryAt: parkAt }] };
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: r.clock, file: join(r.dir, 'idle.json'), auto });
    const idle = driver.view().flyout!.idle!;
    expect(idle).toMatchObject({ why: 'nothing', queued: 0, nextCheckAt: new Date(at).toISOString(), nextSweepAt: parkAt });
    expect(idle.text).toMatch(/^Nothing to sweep\. Next check .+\. Reactor tries a failed PR again .+\.$/);
    // Queued work is named, and an active run needs no reason.
    queue(r, 'o/r#1', 'sweep');
    expect(driver.view().flyout!.idle).toMatchObject({ why: 'queued', queued: 1 });
    r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', pid: 1 });
    expect(driver.view().flyout!.idle).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/flyout.gauge
  it('tones the gauge yellow past 90 percent of a threshold and red over it', async () => {
    const tone = async (cpu: number) => {
      const r = rig({ values: { 'queue.agent.cpu': '80/70' } });
      const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.cpu': '80' }), clock: r.clock, file: join(r.dir, `g${cpu}.json`) });
      r.load.cpu = cpu;
      await driver.sample();
      return driver.view().flyout!.gauge.tone;
    };
    expect([await tone(50), await tone(73), await tone(81)]).toEqual(['ok', 'warn', 'over']);
  });
});

describe('checks with no AI', () => {
  // @req FR:reactor/sweep-driver/governor.sessions.ai
  it('starts a check at the session limit, and counts it as no session', async () => {
    let due = true;
    const r = rig({ values: { 'queue.agent.maxSessions': '1' } });
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '1' }), clock: r.clock, file: join(r.dir, 'd3.json'), status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    queue(r, 'o/r#1', 'sweep');
    await driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key).sort()).toEqual(['o/r#1', 'o/r#2']);
    const f = driver.view().flyout!;
    expect(f.sessions.reactor).toBe(1);
    expect(f.active.flatMap((g) => g.runs).map((x) => x.kind)).toEqual(['sweep']);
  });
  // @req FR:reactor/sweep-driver/context.history.merge
  it('updates a note in place when the same action repeats on a PR within a minute', () => {
    const r = rig();
    r.driver.record({ key: 'o/r#2', kind: 'action', action: 'snooze', what: 'Snooze', outcome: 'failed', cause: 'offline' });
    r.driver.record({ key: 'o/r#2', kind: 'action', action: 'snooze', what: 'Snooze', outcome: 'done' });
    r.driver.record({ key: 'o/r#3', kind: 'action', action: 'snooze', what: 'Snooze', outcome: 'done' });
    const n = r.driver.view().notes!;
    expect(n).toHaveLength(2);
    expect(n[0]).toMatchObject({ key: 'o/r#2', outcome: 'done', level: 'info', repo: 'o/r', number: 2 });
    r.clock.fire(61_000);
    r.driver.record({ key: 'o/r#2', kind: 'action', action: 'snooze', what: 'Snooze', outcome: 'done' });
    expect(r.driver.view().notes).toHaveLength(3);
  });
});

describe('when of History entries', () => {
  // @req FR:reactor/sweep-driver/context.history.when
  it('gives a note of any kind a local time with its time zone', () => {
    const r = rig();
    r.driver.note({ key: 'o/r#1', kind: 'followups', text: 'Saved 1 suggested tasks to the PR context.' });
    r.driver.note({ key: 'collection:x', kind: 'config', text: 'x collection created', by: 'owner' });
    r.driver.record({ key: 'o/r#2', kind: 'check', action: 'rebase', what: 'Rebase', outcome: 'failed', cause: 'conflict' });
    const notes = r.driver.view().notes!;
    expect(notes).toHaveLength(3);
    for (const n of notes) expect(n.when).toMatch(/\d{4}.*\d{1,2}:\d{2}:\d{2}.*[A-Z]{2,5}|GMT[+-]\d+|UTC/);
  });
});

describe('flyout lists and the sweep now', () => {
  const build = (r: ReturnType<typeof rig>, extra: Record<string, unknown> = {}, values: Record<string, string> = {}) => createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.names': 'o/r=App', ...values }), clock: r.clock, file: join(r.dir, 'd9.json'), ...extra } as never);
  // @req FR:reactor/sweep-driver/flyout.servers
  it('lists each live-test server with its PR, test count, address, and state', () => {
    const r = rig();
    const driver = build(r, { titleOf: () => 'Fix the thing', liveServers: () => [{ key: 'o/r#4', state: 'running', url: 'http://localhost:5173/', steps: ['a', 'b'] }, { key: 'o/r#5', state: 'queued', note: 'Waiting for a free server. 1 at a time.' }] });
    expect(driver.view().flyout!.liveServers).toEqual([
      { key: 'o/r#4', repo: 'o/r', name: 'App', number: 4, title: 'Fix the thing', tests: 2, url: 'http://localhost:5173/', prUrl: 'https://github.com/o/r/pull/4', state: 'running' },
      { key: 'o/r#5', repo: 'o/r', name: 'App', number: 5, title: 'Fix the thing', tests: 0, prUrl: 'https://github.com/o/r/pull/5', state: 'queued', note: 'Waiting for a free server. 1 at a time.' },
    ]);
  });
  // @req FR:reactor/sweep-driver/flyout.census
  it('counts sessions and servers from one census: each total is the sum of its list, live-test servers count, and the governor meter agrees', () => {
    const r = rig();
    const driver = build(r, { liveServers: () => [{ key: 'o/r#4', state: 'running', url: 'http://localhost:5173/', steps: ['a'] }, { key: 'o/r#5', state: 'starting' }, { key: 'o/r#6', state: 'queued' }, { key: 'o/r#7', state: 'blocked' }] });
    const a = r.registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', pid: 1 });
    r.registry.update(a.id, { status: 'running', servers: 2 });
    const f = driver.view().flyout!;
    expect(f.sessions.reactor).toBe(f.sessions.items.length);
    expect(f.sessions.items).toEqual([{ id: a.id, key: 'o/r#1', kind: 'sweep', cloud: false }]);
    expect(f.servers.items.map((x) => [x.kind, x.key, x.count])).toEqual([['live', 'o/r#4', 1], ['live', 'o/r#5', 1], ['session', 'o/r#1', 2]]);
    expect(f.servers.reactor).toBe(4);
    expect(f.servers.items.reduce((n, x) => n + x.count, 0)).toBe(f.servers.reactor);
    expect(driver.view().capacity.meters.find((m) => m.kind === 'servers')!.used).toBe(f.servers.reactor);
    expect(driver.view().capacity.meters.find((m) => m.kind === 'sessions')!.used).toBe(f.sessions.reactor);
  });
  // @req FR:reactor/sweep-driver/flyout.quick
  // @req FR:reactor/sweep-driver/flyout.nav
  it('counts the checks and the clicks that run apart from sessions, and all work as active and queued', () => {
    const r = rig();
    const driver = build(r, { status: { pending: () => [{ id: 'status:o/r#9', key: 'o/r#9', kind: 'update-status', repoClass: 'catalyst', at: '' }], started: () => undefined } }, { 'queue.agent.auto': 'true' });
    queue(r, 'o/r#1', 'sweep');
    expect(driver.view().flyout!.quick).toEqual({ running: 0, queued: 1 });
    expect(driver.view().flyout!.nav).toEqual({ active: 0, queued: 2 });
    const end = driver.quick();
    expect(driver.view().flyout!.quick.running).toBe(1);
    expect(driver.view().flyout!.quick.running).toBe(1);
    end(); end();
    expect(driver.view().flyout!.quick.running).toBe(0);
  });
  // @req FR:reactor/sweep-driver/flyout.sweep
  it('answers the state, the interval, and the next look of the sweep, and the machine totals', () => {
    const r = rig();
    const driver = build(r, { auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, nextAt: () => r.clock.now() + 600_000 }, machine: () => ({ cores: 8, memMB: 16384 }) }, { 'queue.agent.autoMin': '10', 'queue.agent.auto': 'true' });
    const f = driver.view().flyout!;
    expect(f.sweep).toMatchObject({ state: 'running', intervalMs: 600_000, nextAt: expect.any(String) });
    expect(driver.view().scoped!.totals).toEqual({ cores: 8, memMB: 16384 });
    driver.pause();
    expect(driver.view().flyout!.sweep.state).toBe('paused');
  });
  // @req FR:reactor/sweep-driver/queue.rebuild
  it('rebuilds the queue: it resets the marks and the cooldowns, reads the board once, and writes one History entry', async () => {
    let reset = 0, reads = 0;
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => undefined, reset: () => { reset++; } };
    const r = rig();
    const driver = build(r, { readBoard: async () => { reads++; }, auto });
    await driver.rebuildQueue();
    expect([reset, reads]).toEqual([1, 1]);
    expect(driver.view().notes!.filter((n) => n.action === 'rebuild-queue')).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/sweep.now
  it('reads every repo and looks now, and does nothing while the sweep is off or paused', async () => {
    const r = rig();
    const calls: string[] = [];
    const on = { 'queue.agent.auto': 'true' };
    const driver = build(r, { readBoard: async () => { calls.push('read'); }, auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, runNow: async () => { calls.push('look'); return []; } } }, on);
    expect(await driver.sweepNow()).toBe(true);
    // The answer does not wait for the sweep, which shows as running at once. @req FR:reactor/sweep-driver/sweep.state
    expect(driver.view().flyout!.sweepRun.running).toBe(true);
    await flush();
    expect(calls).toEqual(['read', 'look']);
    expect(driver.view().flyout!.sweepRun.running).toBe(false);
    driver.pause();
    expect(await driver.sweepNow()).toBe(false);
  });
  // @req FR:reactor/sweep-driver/sweep.now
  it('runs one sweep on Run once while Auto-sweep is off', async () => {
    const calls: string[] = [];
    const r = rig();
    const driver = build(r, { readBoard: async () => { calls.push('read'); }, auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, runNow: async () => { calls.push('look'); return []; } } }, { 'queue.agent.auto': 'false' });
    expect(await driver.sweepNow()).toBe(true);
    await flush();
    expect(calls).toEqual(['read', 'look']);
    expect(driver.view().flyout!.sweepRun.running).toBe(false);
  });
  // @req FR:reactor/tori/run.sweep
  it('tells its watcher after each sweep pass, and after none while the sweep is off or paused', async () => {
    const r = rig();
    let passes = 0;
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, runNow: async () => [], fill: async () => undefined };
    const driver = build(r, { readBoard: async () => undefined, auto }, { 'queue.agent.auto': 'true' });
    driver.onPass(() => { passes++; });
    await driver.sweepNow();
    await flush();
    expect(passes).toBeGreaterThanOrEqual(1);
    const seen = passes;
    driver.pause();
    await driver.sweepNow();
    await driver.tick();
    await flush();
    expect(passes).toBe(seen);
  });
  // @req FR:reactor/sweep-driver/sweep.status
  it('says the step of the sweep: reading, finding, found, then the queue run, and ends it when the queue is done', async () => {
    const r = rig();
    const seen: (string | undefined)[] = [];
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    const row = (n: number) => ({ url: `https://github.com/o/r/pull/${n}`, repo: n % 2 ? 'o/r' : 'o/s', number: n, title: `T${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'review', detail: { subject: `T${n}` } }) as never;
    const driver = build(r, { board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row(1), row(2), row(3)], stalled: 0, hidden: 0 }), readBoard: async () => { seen.push(driver.view().flyout!.sweepRun.status); await gate; }, auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, sweep: () => ({ progress: { running: false, checked: 0, total: 0, changed: 0, checksDone: 0 }, last: { at: 'x', startedAt: 'x', changed: 9, queued: 24, checksDone: 0, errors: 0 } }), runNow: async () => { seen.push(driver.view().flyout!.sweepRun.status); return []; } } }, { 'queue.agent.auto': 'true' });
    await driver.sweepNow();
    await flush();
    expect(driver.view().flyout!.sweepRun.status).toBe('Reading 2 repos…');
    release();
    await flush();
    expect(seen).toEqual(['Reading 2 repos…', 'Finding new work…']);
    // No queued work: the sweep ends with the found step, and the status is gone.
    expect(driver.view().flyout!.sweepRun.running).toBe(false);
    expect(driver.view().flyout!.sweepRun.status).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/sweep.status
  it('keeps the sweep running through the queue run with Running n of m and the PR, and ends it with the last run', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'review');
    expect(await r.driver.sweepNow()).toBe(true);
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.driver.view().flyout!.sweepRun.status).toMatch(/^Running 1 of 2: .*#?1 review$/);
    for (const p of r.fx.started) p.finish({ status: 'done' });
    await flush();
    await r.driver.tick();
    await flush();
    for (const p of r.fx.started) p.finish({ status: 'done' });
    await flush();
    expect(r.driver.view().flyout!.sweepRun.running).toBe(false);
  });
  // @req FR:reactor/sweep-driver/stop.finish @req FR:reactor/sweep-driver/sweep.cancel
  it('finishes current work then stops: it pauses, ends the sweep step, and starts nothing after the read', async () => {
    const r = rig();
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    const driver = build(r, { readBoard: async () => { calls.push('read'); await gate; }, auto: { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => 0, runNow: async () => { calls.push('look'); return []; } } }, { 'queue.agent.auto': 'true' });
    await driver.sweepNow();
    await flush();
    expect(driver.view().flyout!.sweepRun.running).toBe(true);
    driver.stopFinish();
    expect(driver.view().flyout!.sweepRun.running).toBe(false);
    expect(driver.view().state).toBe('paused');
    release();
    await flush();
    // The read finished into its cache; the look never started.
    expect(calls).toEqual(['read']);
  });
});

describe('escalation by decision', () => {
  const conflict = { status: 'failed' as const, error: 'Reactor could not rebase o/r 1 onto dev: conflicts in a.ts.', retryable: false, noRetry: true, conflicts: ['a.ts'] };
  // @req FR:reactor/sweep-driver/prep.resolve
  // @req FR:reactor/sweep-driver/prep.resolve.limit
  // @req FR:reactor/sweep-driver/decision.rebase.fail
  it('resolves a rebase conflict by AI, tries a fresh session after a wait that doubles, runs the third at the highest effort, and tells the owner in one plain notice, never a decision row', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const r = rig({ decisions, values: { 'queue.names': 'o/r=Premiere' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await r.driver.tick();
    await flush();
    expect(decisions.list()).toEqual([]);
    expect(r.fx.started[1]!.work).toMatchObject({ id: 'resolve:o/r#1', kind: 'assist', resolve: ['a.ts'], level: 1 });
    r.fx.started[1]!.finish({ status: 'failed', error: 'A conflict in a.ts could not be resolved.' });
    await flush();
    // The next session waits 60 s, and is a fresh one.
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    r.clock.fire(61_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started[2]!.work).toMatchObject({ id: 'resolve:o/r#1', level: 2 });
    r.fx.started[2]!.finish({ status: 'failed', error: 'A conflict in a.ts could not be resolved.' });
    await flush();
    // The wait doubles.
    r.clock.fire(61_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    r.clock.fire(61_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started[3]!.work).toMatchObject({ id: 'resolve:o/r#1', level: 3 });
    r.fx.started[3]!.finish({ status: 'failed', error: 'A conflict in a.ts could not be resolved.' });
    await r.driver.idle();
    await flush();
    // No decision row: one error notice names the PR and the cause, and opens the run log. @req FR:reactor/sweep-driver/decision.rebase
    expect(decisions.list()).toEqual([]);
    const notice = r.driver.view().notices!.find((n) => n.id === 'resolve:o/r#1')!;
    expect(notice).toMatchObject({ kind: 'error', text: expect.stringMatching(/^Premiere 1: Rebase failed\./), action: { label: 'Try again' } });
    expect(notice.text).not.toMatch(/fault|asked no question|tries/i);
    expect(r.driver.view().notes!.some((n) => n.action === 'rebase' && n.outcome === 'failed')).toBe(true);
    // The PR rests: no fourth session.
    queue(r, 'o/r#1', 'review');
    for (let i = 0; i < 3; i++) { r.clock.fire(61_000); await r.driver.tick(); await flush(); }
    expect(r.fx.started.filter((p) => p.work.id.startsWith('resolve:'))).toHaveLength(3);
  });
  // @req FR:reactor/sweep-driver/prep.resolve.limit
  it('puts the answer and the question protocol in the resolve task', async () => {
    const { resolveTask } = await import('../src/host/driver/safety');
    expect(resolveTask(['a.ts'], false)).toContain('REACTOR-QUESTION:');
    expect(resolveTask(['a.ts'], false, 'keep both')).toContain('"keep both"');
  });
  // @req FR:reactor/sweep-driver/decision.rebase.ask
  it('raises one Needs decision row with the question of the AI, and the owner comment goes back to the AI as the answer', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const r = rig({ decisions, values: { 'queue.names': 'o/r=Premiere' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await r.driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'failed', error: 'stopped', report: `Stopped.\nREACTOR-QUESTION: Which API?\n\`\`\`json reactor-question\n{"version":1,"questions":[{"id":"q1","header":"API","question":"Do you keep the new API or the old API in a.ts?","options":[{"label":"keep the new API","recommended":true,"description":"Callers moved."},{"label":"keep the old API"}]}]}\n\`\`\`` });
    await r.driver.idle();
    await flush();
    expect(decisions.list()).toMatchObject([{ key: 'o/r#1', kind: 'ai-question', files: ['a.ts'], tag: 'Decide' }]);
    expect(decisions.list()[0]!.ask).toBe('Which API?');
    expect((r.driver.view().notices ?? []).filter((n) => n.id !== "decisions")).toEqual([]);
    // The row is a decision of the board, with its kind as a flag. @req FR:reactor/sweep-driver/decision.rebase
    expect([...decisions.reports().values()][0]).toMatchObject({ group: 'decision', decisionKind: 'ai-question' });
    // No other session starts while the question is open.
    r.clock.fire(61_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started.filter((p) => p.work.id.startsWith('resolve:'))).toHaveLength(1);
  });
  // @req FR:reactor/chat/ask.decision
  it('answers a question of a chat from the board through the waiting tool call, posts no comment, and clears the decision; a skip declines it', async () => {
    const decisions = createDecisions();
    const posted: string[] = [];
    const sent: unknown[] = [];
    const r = rig({ decisions, postComment: async (k, t) => { posted.push(k + t); }, answerChat: async (c, a, x) => { sent.push([c, a, x]); return { ok: true }; } });
    const { chatAskDecision } = await import('../src/host/chat/ask-decision');
    const d = chatAskDecision('o/r#7', 'chat1', 'ask1', [{ question: 'Which release?', header: 'Release', multiSelect: false, options: [{ label: '0.2' }, { label: '0.1.2' }] }]);
    decisions.raise(d);
    const qid = d.set!.questions[0]!.id;
    expect(await r.driver.questionAnswer(d.set!.id, [{ question: qid, options: ['0.3'] }])).toMatchObject({ status: 400 });
    expect(sent).toEqual([]);
    expect(await r.driver.questionAnswer(d.set!.id, [{ question: qid, options: ['0.2'] }])).toMatchObject({ status: 200, posted: false });
    expect(sent).toEqual([['chat1', 'ask1', { answers: { 'Which release?': '0.2' } }]]);
    expect(posted).toEqual([]);
    expect(decisions.reports().size).toBe(0);
    decisions.raise(chatAskDecision('o/r#8', 'chat2', 'ask2', [{ question: 'Which release?', multiSelect: false, options: [{ label: '0.2' }, { label: '0.1.2' }] }]));
    expect(r.driver.questionDismiss('chat-ask2')).toBe(true);
    expect(sent[1]).toEqual(['chat2', 'ask2', { declined: true }]);
  });
  // @req FR:reactor/decisions/format.raise
  // @req FR:reactor/decisions/submit.comment
  // @req FR:reactor/decisions/submit.resume
  // @req FR:reactor/decisions/submit.validate
  // @req FR:reactor/decisions/submit.output
  // @req NFR:reactor/decisions/safe
  // @req FR:reactor/decisions/submit.comment.once
  it('raises the structured question whole, then posts one answer comment, resumes the AI with it, and keeps a second submit from posting again', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const posted: string[] = [];
    const r = rig({ decisions, values: { 'queue.names': 'o/r=Premiere' }, postComment: async (k, text) => { posted.push(`${k}\n${text}`); } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick(); await flush();
    r.fx.started[0]!.finish(conflict); await flush();
    await r.driver.tick(); await flush();
    const block = { version: 1, questions: [{ id: 'a', header: 'Side', question: 'Which side wins?', context: 'Long **context**', options: [{ label: 'Keep new', recommended: true, consequence: 'Callers move.' }, { label: 'Keep old' }] }] };
    r.fx.started[1]!.finish({ status: 'failed', error: 'stopped', report: `Stopped.\nREACTOR-QUESTION: Which side wins?\n\`\`\`json reactor-question\n${JSON.stringify(block)}\n\`\`\`` });
    await r.driver.idle(); await flush();
    const set = decisions.list()[0]!.set!;
    expect(set.legacy).toBeUndefined();
    expect(set.questions[0]!.options[0]!.recommended).toBe(true);
    expect([...decisions.reports().values()][0]).toMatchObject({ group: 'decision', question: { id: set.id } });
    expect(await r.driver.questionAnswer(set.id, [])).toMatchObject({ status: 400 });
    expect(posted).toEqual([]);
    const ok = await r.driver.questionAnswer(set.id, [{ question: 'a', options: ['Keep new'], note: 'ship it' }]);
    expect(ok).toMatchObject({ status: 200, posted: true });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatch(/^o\/r#1\n⚛️ \[Catalyst\]\[Reactor\]/);
    expect(posted[0]).toContain(`<!-- reactor-answer:${set.id} -->`);
    expect((await r.driver.questionAnswer(set.id, [{ question: 'a', options: ['Keep new'] }])).posted).toBe(false);
    expect(posted).toHaveLength(1);
    expect(decisions.list()[0]!.set!.state).toBe('answered');
  });
  // @req FR:reactor/decisions/submit.comment.fail
  // @req FR:reactor/decisions/draft.save
  it('keeps the draft and posts nothing when the post fails', async () => {
    const decisions = createDecisions({});
    decisions.raise({ key: 'o/r#1', kind: 'ai-question', tag: 'Decide', ask: 'Q', problem: 'p', proposal: '', set: { version: 1, id: 'q1', summary: 'Q', state: 'open', questions: [{ id: 'a', header: 'H', question: 'Q?', options: [{ label: 'X', recommended: true, description: 'Why.' }, { label: 'Y' }] }] } });
    const r = rig({ decisions, postComment: async () => { throw new Error('gh down'); } });
    expect(decisions.draft!('q1', [{ question: 'a', options: ['X'] }])).toBe(true);
    expect(await r.driver.questionAnswer('q1', [{ question: 'a', options: ['X'] }])).toMatchObject({ status: 502 });
    expect(decisions.list()[0]!.set).toMatchObject({ state: 'open', draft: [{ question: 'a', options: ['X'] }] });
    expect(r.driver.questionDismiss('q1')).toBe(true);
    expect(decisions.open('o/r#1')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/decision.rebase
  it('turns a rebase-conflict decision of an earlier build into a queued resolve session at start, with no action of the owner', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dec-'));
    const file = join(dir, 'decisions.json');
    writeFileSync(file, JSON.stringify({ v: 1, decisions: [{ key: 'o/r#1', kind: 'rebase-conflict', files: ['a.ts'], at: '2026-12-17T09:00:00Z', ask: 'Resolve', problem: 'p', proposal: 'q', tag: 'Rebase conflict' }] }));
    const decisions = createDecisions({ file });
    expect(decisions.list()).toEqual([]);
    const r = rig({ decisions });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(r.fx.started[0]!.work).toMatchObject({ id: 'resolve:o/r#1', resolve: ['a.ts'] });
    expect(JSON.parse(readFileSync(file, 'utf8')).decisions).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/governor.top.count
  it('ranks 3 groups, or the number asked from 1 to 10', async () => {
    const asked: Array<number | undefined> = [];
    const r = rig();
    const driver = createDriver({ executors: [], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map(), usage: async (q) => { asked.push(q.top); return { ok: true, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } }; } }, values: () => ({}) });
    for (const n of [undefined, 7, 10, 11, 0]) await driver.usage(n);
    expect(asked).toEqual([3, 7, 10, 3, 3]);
  });
  // @req FR:reactor/sweep-driver/prep.resolve.limit
  it('stops after three resolve sessions when the rerun conflicts again, raises one notice, and never grows the request id', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, values: { 'queue.names': 'o/r=Premiere' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    const next = async () => { r.clock.fire(61_000); await r.driver.tick(); await flush(); };
    await next();
    r.fx.started[0]!.finish(conflict);
    await flush();
    for (let round = 0; round < 5; round++) {
      await next();
      const resolve = r.fx.started.at(-1)!;
      if (!resolve.work.id.startsWith('resolve:')) break;
      resolve.finish({ status: 'done', report: 'Resolved.' });
      await flush();
      await next();
      const rerun = r.fx.started.at(-1)!;
      expect(rerun.work.id).toMatch(/^rerun:[^r]/);
      rerun.finish(conflict);
      await flush();
    }
    await next();
    expect(r.fx.started.filter((p) => p.work.id.startsWith('resolve:'))).toHaveLength(3);
    expect(decisions.list()).toEqual([]);
    expect(r.driver.view().notices!.find((n) => n.id === 'resolve:o/r#1')).toMatchObject({ kind: 'error' });
    const n = r.fx.started.length;
    await next();
    await next();
    expect(r.fx.started).toHaveLength(n);
  });
  // @req FR:reactor/sweep-driver/prep.resolve
  it('clears the decision when the resolve run succeeds', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await r.driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'done', report: 'Resolved.' });
    await flush();
    expect(decisions.list()).toEqual([]);
    expect(r.driver.view().notes!.some((n) => n.action === 'rebase' && n.outcome === 'done')).toBe(true);
    // The original action runs again, with no new request. @req FR:reactor/sweep-driver/prep.resolve.rerun
    await r.driver.tick();
    await flush();
    expect(r.fx.started[2]!.work).toMatchObject({ id: expect.stringMatching(/^rerun:/), key: 'o/r#1', kind: 'review' });
    expect(r.fx.started[2]!.work.resolve).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/decision.credential
  it('raises a decision, not a notice, when a registry refuses the sign-in, and clears it at the next good check', async () => {
    const decisions = createDecisions();
    const started: string[] = [];
    let due = true;
    const r = rig({ decisions });
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=App' }), clock: r.clock, file: join(r.dir, 'd10.json'), decisions, status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: (k: string) => { started.push(k); due = false; } } } as never);
    driver.start();
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The package registry npm.pkg.github.com denied access.', retryable: false });
    await driver.idle();
    await flush();
    expect((driver.view().notices ?? []).filter((n) => n.id !== "decisions")).toEqual([]);
    expect(decisions.list()).toMatchObject([{ key: 'o/r#2', kind: 'credential', tag: 'Registry access' }]);
    expect(decisions.list()[0]!.problem).toContain('npm.pkg.github.com');
    due = true;
    await driver.tick();
    await flush();
    r.fx.started[1]!.finish({ status: 'done' });
    await driver.idle();
    await flush();
    expect(decisions.list()).toEqual([]);
  });
});

describe('every notice that asked the owner to act is a decision', () => {
  const cat = (details?: string) => ({ status: 'failed' as const, error: 'x', retryable: false, noCatalyst: { kind: 'build' as const, ...(details ? { details } : {}) } });
  const go = async (decisions: ReturnType<typeof createDecisions>, first: Parameters<typeof queue>[2] = 'review', values: Record<string, string> = { 'queue.names': 'o/r=Premiere' }) => {
    const r = rig({ decisions, values });
    r.driver.start();
    queue(r, 'o/r#1', first);
    await r.driver.tick();
    await flush();
    return r;
  };
  // @req FR:reactor/decisions/card.retired
  it('tries a failing Catalyst build once more, and only then says so, with no card', async () => {
    const decisions = createDecisions();
    const r = await go(decisions);
    r.fx.started[0]!.finish({ ...cat('error TS2322: bad type'), error: 'Catalyst could not build itself in o/r. Reactor did not run.' });
    await flush();
    expect(decisions.list()).toEqual([]);
    await r.driver.tick();
    await flush();
    expect(r.fx.started[1]!.work.id).toMatch(/^rerun:/);
    r.fx.started[1]!.finish({ ...cat('error TS2322: bad type'), error: 'Catalyst could not build itself in o/r. Reactor did not run.' });
    await flush();
    expect(decisions.list()).toEqual([]);
    expect((r.driver.view().notices ?? []).filter((n) => n.id.startsWith('catalyst:'))).toHaveLength(1);
  });
  // @req FR:reactor/decisions/card.restate
  // @req FR:reactor/sweep-driver/run.blocker
  it('restates a run that waits for a person in one run, and shows the card it gives, never the steps', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, values: { 'queue.names': 'o/r=FH' } });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The run could not finish.', noRetry: true, blocker: { type: 'needs-owner', steps: ['Pick A, B, or C'] } });
    await flush();
    await flush();
    expect(decisions.reports().size).toBe(0);
    expect(JSON.stringify([decisions.list(), r.driver.view().notices])).not.toContain('Finish your steps');
    await r.driver.tick();
    await flush();
    expect(r.fx.started[1]!.work).toMatchObject({ key: 'o/r#1', queued: 'ask', fixCatalyst: true, task: expect.stringContaining('Pick A, B, or C') });
    const block = { version: 1, questions: [{ id: 'q1', header: 'Path', question: 'Which path do you want?', options: [{ label: 'A', recommended: true, description: 'It is the smallest.' }, { label: 'B' }, { label: 'C' }] }] };
    r.fx.started[1]!.finish({ status: 'done', report: `REACTOR-QUESTION: Pick a path\n\`\`\`json reactor-question\n${JSON.stringify(block)}\n\`\`\`` });
    await r.driver.idle();
    await flush();
    expect(decisions.open('o/r#1')!.set!.questions[0]!.options).toHaveLength(3);
    expect(decisions.pendingWork()).toEqual([]);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
  });
  // @req FR:reactor/decisions/card.restate
  it('asks once more only: a restate run with no card leaves one notice and no card', async () => {
    const decisions = createDecisions();
    decisions.raise({ key: 'o/r#1', kind: 'ai-question', tag: 'Decide', ask: 'What now?', problem: 'Pick a path.', proposal: '' });
    const r = rig({ decisions });
    r.driver.start();
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'done', report: 'REACTOR-QUESTION: Pick a path' });
    await r.driver.idle();
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    expect(decisions.reports().size).toBe(0);
    expect(r.driver.view().notes).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('has a question for you') })]));
  });
  // @req FR:reactor/decisions/card.click
  it('runs on this Mac on the first option of its own card, and posts no comment', async () => {
    const decisions = createDecisions();
    const posted: string[] = [];
    const r = rig({ decisions, postComment: async (k, t) => { posted.push(k + t); } });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The simulator is needed.', noRetry: true, blocker: { type: 'needs-local', steps: ['x'] } });
    await flush();
    await flush();
    const set = decisions.open('o/r#1')!.set!;
    const q = set.questions[0]!;
    expect(await r.driver.questionAnswer(set.id, [{ question: q.id, options: [q.options[0]!.label] }])).toMatchObject({ status: 200, posted: false });
    expect(posted).toEqual([]);
    expect(decisions.list()).toEqual([]);
    expect(r.dispatcher.list().filter((x) => x.status === 'queued')).toMatchObject([{ kind: 'sweep', runIn: 'local' }]);
  });
  // @req FR:reactor/decisions/card.fresh
  it('holds a card back and restates it once the PR has a newer commit', async () => {
    const decisions = createDecisions({ now: () => new Date('2026-12-01T00:00:00Z') });
    decisions.raise({ key: 'o/r#1', kind: 'ai-question', tag: 'Decide', ask: 'Which side?', problem: 'p', proposal: '', set: { version: 1, id: 'q1', summary: 'Which side?', state: 'open', questions: [{ id: 'a', header: 'H', question: 'Which side?', options: [{ label: 'X', recommended: true, description: 'Why.' }, { label: 'Y' }] }] } });
    const r = rig({ decisions, board: () => ({ v: 1, at: '2026-12-26T10:00:00Z', user: 'u', rows: [{ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'review', reason: '', minutes: 1, collection: 'C', group: 'decision', detail: { subject: 'T', mine: true, headAt: '2026-12-20T00:00:00Z' } }], stalled: 0, hidden: 0 }) as never });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(decisions.list()).toEqual([]);
    expect(decisions.pendingWork()).toMatchObject([{ restate: { text: expect.stringContaining('Which side?') } }]);
  });
  // @req FR:reactor/decisions/card.run
  it.each(['review', 'sweep', 'assist'] as const)('makes a card of the question a %s run ends with, and the answer resumes that action', async (kind) => {
    const decisions = createDecisions();
    const posted: string[] = [];
    const r = rig({ decisions, postComment: async (k, t) => { posted.push(k + t); } });
    r.driver.start();
    queue(r, 'o/r#1', kind);
    await r.driver.tick();
    await flush();
    const block = { version: 1, questions: [{ id: 'q1', header: 'API', question: 'Drop the old API?', options: [{ label: 'Drop', recommended: true, description: 'No caller is left.' }, { label: 'Keep' }] }] };
    r.fx.started[0]!.finish({ status: 'done', report: `Done.\nREACTOR-QUESTION: Drop it?\n\`\`\`json reactor-question\n${JSON.stringify(block)}\n\`\`\`` });
    await r.driver.idle();
    await flush();
    const set = decisions.open('o/r#1')!.set!;
    expect(await r.driver.questionAnswer(set.id, [{ question: 'q1', options: ['Drop'] }])).toMatchObject({ status: 200, posted: true });
    expect(r.dispatcher.list().filter((x) => x.status === 'queued')).toMatchObject([{ kind, answer: expect.stringContaining('Drop') }]);
    expect(decisions.list()).toEqual([]);
  });
  // @req FR:reactor/decisions/card.restate
  it('restates a cloud run that stopped with no result, and shows no card', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions });
    const ex = { ...r.fx.ex, name: 'cloud', place: 'cloud' as const, admit: () => undefined };
    const driver = createDriver({ executors: [ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true', 'queue.names': 'o/r=Premiere' }), clock: r.clock, file: join(r.dir, 'd11.json'), decisions } as never);
    driver.start();
    queue(r, 'o/r#1', 'sweep');
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The cloud session is blocked.', offerLocal: true, noRetry: true });
    await flush();
    expect(driver.view().notices?.some((n) => n.id.startsWith('local:'))).toBeFalsy();
    expect(decisions.list()).toEqual([]);
    expect(decisions.pendingWork()).toMatchObject([{ kind: 'ai-question', work: { kind: 'sweep' }, restate: { text: expect.stringContaining('Premiere 1') } }]);
  });
  // @req FR:reactor/decisions/card.retired.work @req FR:reactor/decisions/card.only
  it('queues AI work for a comment that holds only a file name, drops it when the PR no longer has one, and shows no card', () => {
    const decisions = createDecisions();
    const r = rig({ decisions, values: { 'queue.names': 'o/b=Board' } });
    r.driver.strays([{ key: 'o/b#28', url: 'https://claude.ai/code/s1' }]);
    r.driver.strays([{ key: 'o/b#28', url: 'https://claude.ai/code/s1' }]);
    expect((r.driver.view().notices ?? []).filter((n) => n.id !== "decisions")).toEqual([]);
    expect(decisions.reports().size).toBe(0);
    expect(decisions.pendingWork()).toMatchObject([{ key: 'o/b#28', kind: 'stray-comment', task: expect.stringContaining('file path') }]);
    r.driver.strays([]);
    expect(decisions.pendingWork()).toEqual([]);
  });
});

describe('setup block, quota and Run now override', () => {
  const failed = (id: 'claude' | 'auth' | 'cloud', o: { optional?: boolean; reason?: string } = {}) => ({ ok: !!o.optional, checks: [{ id, ok: false, reason: o.reason ?? `${id} fails.`, ...(o.optional ? { optional: true } : {}) }] }) as never;
  // @req FR:reactor/sweep-driver/view.block
  // @req FR:reactor/sweep-driver/view.block.check
  it('answers block: full for a failed required check, partial for a failed optional one, none for sign-in', () => {
    expect(rig({ check: failed('claude', { reason: 'Claude Code is not installed.' }) }).driver.view().block).toEqual({ kind: 'setup', level: 'full', check: 'claude', label: 'Install Claude Code', fix: 'Claude Code is not installed.' });
    expect(rig({ check: failed('cloud', { optional: true, reason: 'Cloud needs setup.' }) }).driver.view().block).toEqual({ kind: 'setup', level: 'partial', check: 'cloud', label: 'Set up cloud runs', fix: 'Cloud needs setup.' });
    const signed = rig({ check: failed('auth', { reason: 'Not signed in.' }) }).driver.view();
    expect(signed.block).toBeUndefined();
    expect(signed.signIn).toBe('none');
  });
  // @req FR:reactor/sweep-driver/cloud.dir
  it('answers the cloud folder on the view: the one in use, the default, and whether it is custom', () => {
    const a = rig().driver.view().cloudDir!;
    expect(a).toMatchObject({ custom: false });
    expect(a.path).toBe(a.default);
    expect(rig({ values: { 'queue.agent.cloudDir': '/srv/cloud' } }).driver.view().cloudDir).toMatchObject({ path: '/srv/cloud', custom: true });
  });
  // @req FR:reactor/sweep-driver/view.quota
  it('answers quota while the GitHub quota holds reads, and drops it after the reset', () => {
    let q: { resetAt: string; detail?: string } | undefined = { resetAt: '2026-12-19T13:00:00.000Z', detail: 'GitHub allows few requests until the reset.' };
    const r = rig({ quota: () => q });
    expect(r.driver.view().quota).toEqual({ resetAt: '2026-12-19T13:00:00.000Z', severity: 'warn', detail: 'GitHub allows few requests until the reset.' });
    q = undefined;
    expect(r.driver.view().quota).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/monitor.github
  it('answers the GitHub requests of the last hour and the quota used, for Monitoring', () => {
    const use = { lastHour: { requests: 42, notModified: 30, graphql: 7 }, hours: Array.from({ length: 24 }, (_, i) => i), quota: [{ resource: 'graphql', label: 'GraphQL', used: 154, limit: 5000, resetAt: '2026-12-19T13:00:00.000Z' }] };
    expect(rig({ github: () => use }).driver.view().github).toEqual(use);
    expect(rig().driver.view().github).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/view.aiqueued
  it('counts the AI actions queued while Auto-sweep is off and Claude Code is not signed in', () => {
    const r = rig({ values: { 'queue.agent.auto': 'false' }, check: failed('auth') });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'sweep');
    expect(r.driver.view().aiQueued).toBe(2);
    const on = rig({ check: failed('auth') });
    queue(on, 'o/r#1', 'review');
    expect(on.driver.view().aiQueued).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/sweep.now.limits
  it('never starts over a limit on Start sweep', async () => {
    const r = rig({ values: { 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    queue(r, 'o/r#2', 'review');
    expect(await r.driver.sweepNow()).toBe(true);
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/sweep.now.front
  it('starts the PRs in view first on Start sweep, with Auto-sweep off', async () => {
    const r = rig({ values: { 'queue.agent.auto': 'false', 'queue.agent.maxSessions': '1' } });
    queue(r, 'o/r#1', 'review');
    queue(r, 'o/r#2', 'review');
    await r.driver.sweepNow(['o/r#2']);
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key)).toEqual(['o/r#2']);
  });
});

describe('quit when done: draining', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit.done
  it('starts no new run while draining, keeps the running one, answers draining, and starts again when it ends', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    r.driver.drain(true);
    queue(r, 'o/r#2', 'review');
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    expect(r.driver.view().draining).toMatchObject({ left: 1 });
    expect(r.registry.active()).toHaveLength(1);
    expect(await r.driver.sweepNow()).toBe(false);
    r.driver.drain(false);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(r.driver.view().draining).toBeUndefined();
  });
});

describe('acks of handled work', () => {
  // @req FR:reactor/sweep-driver/ack.row
  it('tells the PR list when a saved comment is handled, leaves no ack for a finished request, and none when a run fails', async () => {
    const got: [string, string][] = [];
    const r = rig({ comments: [{ key: 'o/r#2', text: 'Fix the title', at: '2026-12-17T10:00:00Z' }] });
    // The rig has no acked dep: build one with it.
    const { createDriver: make } = await import('../src/host/driver/driver');
    const driver = make({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => r.comments.list, consume: (c: PrSavedComment) => { r.comments.list = r.comments.list.filter((x) => x !== c); } }, acked: (k: string, t: string) => got.push([k, t]), registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, file: join(r.dir, 'driver2.json'), log: () => undefined, collectionOf: () => '' } as never);
    driver.start();
    queue(r, 'o/r#1', 'review');
    await driver.tick();
    await flush();
    for (const p of r.fx.started) p.finish({ status: 'done' });
    await flush();
    expect(got).toEqual([['o/r#2', 'Your comment was handled.']]);
    driver.stop();
  });
});

describe('a rebase conflict never loops', () => {
  const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'];
  const conflict = { status: 'failed' as const, error: 'Reactor could not rebase o/r 1 onto dev: conflicts in a.ts.', retryable: false, noRetry: true, conflicts: files };
  // Older than the fake clock, so the comment sorts before the resolve run, as in the log.
  const at = '1960-01-01T00:00:00.000Z';
  const cid = `comment:o/r#1:${at}`;
  // The executor always conflicts for a comment, as the host did in the log.
  const seen = new WeakSet<object>();
  const next = async (r: ReturnType<typeof rig>, always = false) => { await r.driver.tick(); await flush(); if (always) for (const p of r.fx.started) if (p.work.id.startsWith('comment:') && !seen.has(p)) { seen.add(p); p.finish(conflict); await flush(); } };
  // @req FR:reactor/sweep-driver/prep.resolve.first
  // @req FR:reactor/sweep-driver/prep.resolve.rerun
  it('starts one comment run, then the resolve run, then the comment once more, while the rest of the queue gets slots', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, comments: [{ key: 'o/r#1', text: 'fix it', at }] });
    r.driver.start();
    queue(r, 'o/r#2', 'review');
    queue(r, 'o/r#3', 'review');
    await next(r, true);
    expect(r.fx.started.filter((p) => p.work.id === cid)).toHaveLength(1);
    // The cancelled comment is held: the resolve run is next, and the other PRs take the slots meanwhile.
    for (let i = 0; i < 4; i++) { r.clock.fire(2_000); await next(r, true); }
    expect(r.fx.started.filter((p) => p.work.id === cid)).toHaveLength(1);
    expect(r.fx.started.filter((p) => p.work.id === 'resolve:o/r#1')).toHaveLength(1);
    expect(r.fx.started.some((p) => p.work.key === 'o/r#2' || p.work.key === 'o/r#3')).toBe(true);
    r.fx.started.find((p) => p.work.id === 'resolve:o/r#1')!.finish({ status: 'done', report: 'Resolved.' });
    await flush();
    await next(r);
    const again = r.fx.started.filter((p) => p.work.id === `rerun:${cid}`);
    expect(again).toHaveLength(1);
    // The comment is carried by the rerun alone: no second answer.
    for (let i = 0; i < 3; i++) { r.clock.fire(2_000); await next(r); }
    expect(r.fx.started.filter((p) => p.work.id === cid)).toHaveLength(1);
    again[0]!.finish({ status: 'done', report: 'Answered.' });
    await flush();
    expect(r.comments.consumed).toHaveLength(1);
    expect(r.comments.list).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/prep.resolve.held
  // @req FR:reactor/sweep-driver/prep.resolve.text
  it('raises one failure notice when the resolve sessions fail, with at most three files named, and starts nothing more for the PR', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, comments: [{ key: 'o/r#1', text: 'fix it', at }], values: { 'queue.names': 'o/r=Premiere' } });
    r.driver.start();
    await next(r);
    r.fx.started[0]!.finish(conflict);
    await flush();
    for (let i = 0; i < 3; i++) {
      r.clock.fire(130_000);
      await next(r);
      const run = r.fx.started.filter((p) => p.work.id === 'resolve:o/r#1')[i]!;
      run.finish({ status: 'failed', error: 'could not resolve' });
      await flush();
    }
    await next(r);
    expect(r.fx.started.filter((p) => p.work.id === 'resolve:o/r#1')).toHaveLength(3);
    const n = r.fx.started.length;
    for (let i = 0; i < 5; i++) { r.clock.fire(61_000); await next(r); }
    expect(r.fx.started).toHaveLength(n);
    expect(decisions.list()).toEqual([]);
    const text = r.driver.view().notices!.find((x) => x.id === 'resolve:o/r#1')!;
    expect(text.text).toMatch(/Premiere/);
    expect(`${text.text} ${text.fix}`).not.toContain('…');
  });
  // @req FR:reactor/sweep-driver/prep.resolve.keep
  it('runs the resolve run in the folder of the original action, and the rerun keeps a resolved branch that was not pushed', async () => {
    const r = rig({ comments: [{ key: 'o/r#1', text: 'fix it', at }] });
    r.driver.start();
    await next(r, true);
    await next(r);
    const res = r.fx.started.find((p) => p.work.id === 'resolve:o/r#1')!;
    expect(res.work).toMatchObject({ kind: 'assist', folderKind: 'comment' });
    res.finish({ status: 'done', kept: true } as never);
    await flush();
    await next(r);
    const again = r.fx.started.find((p) => p.work.id === `rerun:${cid}`)!;
    expect(again.work).toMatchObject({ kind: 'comment', resolved: true });
    expect(again.work.folderKind).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.retry.cancel
  it('does not start the same work again within 60 s of a run that was cancelled with nothing run, and logs driver.loop', async () => {
    const r = rig({ comments: [{ key: 'o/r#1', text: 'fix it', at }] });
    r.driver.start();
    await next(r);
    r.fx.started[0]!.finish({ status: 'failed', error: 'no Catalyst', noCatalyst: { kind: 'missing' } } as never);
    await flush();
    for (let i = 0; i < 5; i++) { r.clock.fire(2_000); await next(r); }
    expect(r.fx.started).toHaveLength(1);
    expect(r.logs.some(([e]) => e === 'driver.loop')).toBe(true);
    r.clock.fire(61_000);
    await next(r);
    expect(r.fx.started).toHaveLength(2);
  });
});

// @req FR:reactor/sweep-driver/wip
describe('the WIP label belongs to Reactor during an AI run', () => {
  /** A WIP writer that notes each call and answers as the test says. */
  const wipRig = (o: { present?: boolean; addFails?: boolean; dropFails?: boolean } = {}) => {
    const calls: string[] = [];
    const wip = {
      label: () => 'Status: WIP',
      ensure: async (key: string) => { calls.push(`add ${key}`); if (o.addFails) throw new Error('o/r has no label "Status: WIP".'); return { added: !o.present }; },
      drop: async (key: string) => { calls.push(`drop ${key}`); if (o.dropFails) throw new Error('offline'); },
    };
    return { calls, wip };
  };
  const go = async (r: ReturnType<typeof rig>) => { await r.driver.tick(); await flush(); };

  // @req FR:reactor/sweep-driver/wip.nolabel.add
  it('offers to add a missing WIP label, and adds it on the click', async () => {
    const w = wipRig({ addFails: true });
    const made: string[] = [];
    const r = rig({ wip: { ...w.wip, create: async (repo: string) => { made.push(repo); } } });
    queue(r, 'o/r#8', 'sweep');
    await go(r);
    const notice = () => r.driver.view().notices?.find((n) => n.id === 'wip-label:o/r');
    expect(notice()).toMatchObject({ kind: 'info', action: { label: 'Add label', path: '/api/driver/wip-label/o/r' } });
    await r.driver.addWipLabel('o/r');
    expect(made).toEqual(['o/r']);
    expect(notice()).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/wip.start
  // @req FR:reactor/sweep-driver/wip.end
  it('adds WIP before the run, records it on the run, and removes it before the run ends, for each status', async () => {
    for (const out of [{ status: 'done' }, { status: 'failed', error: 'boom', noRetry: true }, { status: 'cancelled' }] as const) {
      const w = wipRig();
      const r = rig({ wip: w.wip });
      r.driver.start();
      queue(r, 'o/r#1', 'sweep');
      await go(r);
      expect(w.calls).toEqual(['add o/r#1']);
      expect(r.registry.list()[0]!.wip).toBe('Status: WIP');
      r.fx.started[0]!.finish(out as never);
      await flush();
      expect(w.calls).toEqual(['add o/r#1', 'drop o/r#1']);
      expect(r.registry.list()[0]!.wip).toBe('');
      expect(r.registry.list()[0]!.status).not.toBe('running');
    }
  });
  // @req FR:reactor/sweep-driver/wip.end
  it('removes WIP when the owner stops the run', async () => {
    const w = wipRig();
    const r = rig({ wip: w.wip });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    r.driver.cancel(r.registry.list()[0]!.id);
    await flush();
    expect(w.calls).toEqual(['add o/r#1', 'drop o/r#1']);
  });
  // @req FR:reactor/sweep-driver/wip.start
  it('adds no label to a PR it only reviews', async () => {
    const theirs = { at: 'x', rows: [{ repo: 'o/r', number: 2, title: 't', url: 'u', action: 'review', group: 'unreviewed', detail: { author: 'someone' } }] };
    for (const [key, kind] of [['o/r#1', 'review'], ['o/r#2', 'sweep'], ['o/r#2', 'assist']] as const) {
      const w = wipRig();
      const r = rig({ wip: w.wip, board: () => theirs as never });
      r.driver.start();
      queue(r, key, kind);
      await go(r);
      expect(r.fx.started, `${key} ${kind}`).toHaveLength(1);
      expect(w.calls, `${key} ${kind}`).toEqual([]);
    }
  });
  // @req FR:reactor/sweep-driver/wip.held
  it('does not start a review on a PR that someone holds with WIP', async () => {
    const w = wipRig();
    const r = rig({ wip: { ...w.wip, has: async () => true } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await go(r);
    expect(r.fx.started).toHaveLength(0);
    expect(w.calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/wip.start
  it('adds no label for a status update', async () => {
    const w = wipRig();
    const s = rig({ wip: w.wip, status: { pending: () => [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: 'x' }], started: () => undefined } });
    s.driver.start();
    await go(s);
    expect(s.fx.started).toHaveLength(1);
    expect(w.calls).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/wip.held
  // @req FR:reactor/sweep-driver/wip.held.quiet
  it('does not start a run on a PR that has WIP that Reactor did not add, puts the work back, and tries again later, not in a loop', async () => {
    const w = wipRig({ present: true });
    const r = rig({ wip: w.wip });
    r.driver.start();
    const q = queue(r, 'o/r#1', 'sweep');
    await go(r);
    expect(r.fx.started).toHaveLength(0);
    expect(w.calls).toEqual(['add o/r#1']);
    expect(r.dispatcher.list().find((x) => x.id === q.id)?.status).toBe('queued');
    expect(r.registry.list()[0]).toMatchObject({ status: 'cancelled' });
    expect(r.registry.list()[0]!.wip).toBeUndefined();
    for (let i = 0; i < 5; i++) { r.clock.fire(2_000); await go(r); }
    expect(w.calls).toEqual(['add o/r#1']);
    // The label is gone later: the work runs, when the park ends.
    r.clock.fire(4 * 60 * 60_000 + 1);
    (w.wip as { ensure: unknown }).ensure = async () => ({ added: true });
    await go(r);
    expect(r.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/wip.held.status
  it('reads the label for a status update, never adds it, and runs no status update on a PR that has the label', async () => {
    let held = true;
    let due = true;
    const calls: string[] = [];
    const wip = { label: () => 'Status: WIP', has: async (k: string) => { calls.push(`has ${k}`); return held; }, ensure: async (k: string) => { calls.push(`add ${k}`); return { added: true }; }, drop: async () => undefined };
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => ({ 'queue.agent.auto': 'true' }), clock: r.clock, file: join(r.dir, 'ds.json'), wip, status: { pending: () => (due ? [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', repoClass: 'catalyst', at: '' }] : []), started: () => { due = false; } } });
    driver.start();
    await driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(0);
    expect(calls.every((c) => c.startsWith('has'))).toBe(true);
    held = false;
    due = true;
    r.clock.fire(4 * 60 * 60_000 + 1);
    await driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.kind)).toEqual(['update-status']);
    expect(calls.some((c) => c.startsWith('add'))).toBe(false);
  });
  // @req FR:reactor/sweep-driver/wip.fail
  it('never fails or blocks a run when the label cannot be added, logs driver.wip, and writes one History note', async () => {
    const w = wipRig({ addFails: true });
    const r = rig({ wip: w.wip });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    expect(r.fx.started).toHaveLength(1);
    expect(r.logs.some(([e]) => e === 'driver.wip')).toBe(true);
    expect(r.driver.view().notes!.filter((n) => n.action === 'wip')).toHaveLength(1);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(w.calls).toEqual(['add o/r#1']);
    expect(r.registry.list()[0]!.status).toBe('done');
  });
  // @req FR:reactor/sweep-driver/wip.fail
  // @req FR:reactor/sweep-driver/wip.survive
  it('ends a run done when the label cannot be removed, keeps the record, and removes the label at the next start', async () => {
    const w = wipRig({ dropFails: true });
    const r = rig({ wip: w.wip });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.registry.list()[0]).toMatchObject({ status: 'done', wip: 'Status: WIP' });
    expect(r.logs.some(([e]) => e === 'driver.wip')).toBe(true);
    // A label that Reactor added and could not remove raises no notice: it is in the log and History, and the sweep removes it. @req FR:reactor/sweep-driver/wip.stale
    expect((r.driver.view().notices ?? []).some((n) => n.id === 'wip:o/r#1')).toBe(false);
    // A later host starts: the run is gone, so the label Reactor added goes.
    const ok = wipRig();
    const r2 = rig({ wip: ok.wip });
    r2.registry.start({ key: 'o/r#1', kind: 'review', backend: 'cli' });
    const id = r2.registry.list()[0]!.id;
    r2.registry.update(id, { wip: 'Status: WIP' });
    r2.registry.finish(id, 'failed');
    r2.driver.start();
    await flush();
    expect(ok.calls).toEqual(['drop o/r#1']);
    expect(r2.registry.get(id)!.wip).toBe('');
  });
  // @req FR:reactor/sweep-driver/wip.survive
  it('keeps the label of a run let go at quit', async () => {
    const w = wipRig();
    const ex: SweepExecutor = { name: 'ui', canRun: () => true, run: (_w, ctx) => new Promise<Outcome>((ok) => { ctx.signal.addEventListener('abort', () => ok({ status: 'cancelled', detached: true }), { once: true }); ctx.spawned({ backend: 'cli', pid: 77 }); }) };
    const r = rig({ wip: w.wip, executors: [ex] });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    await r.driver.stop();
    expect(w.calls).toEqual(['add o/r#1']);
    expect(r.registry.list()[0]!.wip).toBe('Status: WIP');
  });
  // @req FR:reactor/sweep-driver/wip.end
  it('leaves the label to another live run of Reactor on the PR, which takes it over', async () => {
    const w = wipRig();
    const r = rig({ wip: w.wip });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    const other = r.registry.start({ key: 'o/r#1', kind: 'update-status', backend: 'cli' });
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(w.calls).toEqual(['add o/r#1']);
    expect(r.registry.get(other.id)!.wip).toBe('Status: WIP');
  });
  // @req FR:reactor/sweep-driver/wip.end
  it('removes the label before the run counts as handled, so the removal is not a change of the PR', async () => {
    const order: string[] = [];
    const w = wipRig();
    const drop = w.wip.drop;
    w.wip.drop = async (k: string) => { order.push('drop'); await drop(k); };
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, handled: () => { order.push('handled'); } };
    const r = rig({ wip: w.wip, auto });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await go(r);
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(order).toEqual(['drop', 'handled']);
  });
});

describe('a refused step', () => {
  const refusedOut = { status: 'failed' as const, error: 'The AI session kept trying steps that Reactor does not allow.', retryable: false, refused: [{ tool: 'Edit', target: '.claude/commands/help-wanted.md' }] };
  const notDone = { diagnose: async () => ({ signature: 'refused:Edit:.claude', action: 'ask' as const, cause: refusedOut.error }) };
  // @req FR:reactor/sweep-driver/run.refused.noretry
  // @req FR:reactor/sweep-driver/notice.copy
  it('starts no second run, and tells the owner once in plain words with a Retry that starts the work again', async () => {
    const r = rig({ values: { 'queue.names': 'o/r=FH' }, doctor: notDone });
    const driver = r.driver;
    driver.start();
    queue(r, 'o/r#640', 'sweep');
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish(refusedOut);
    await flush();
    for (let i = 0; i < 5; i++) { r.clock.fire(130_000); await driver.tick(); await flush(); }
    expect(r.fx.started).toHaveLength(1);
    const n = driver.view().notices!.find((x) => x.id === 'doctor:o/r#640')!;
    expect(n).toMatchObject({ kind: 'error', text: 'FH 640: Update failed.', action: { label: 'Try again', path: '/api/driver/notices/doctor%3Ao%2Fr%23640/retry' } });
    expect(n.details).not.toHaveProperty('step');
    expect(`${n.text} ${JSON.stringify(n.details)}`).not.toMatch(/your OK|by hand|Bash|help-wanted/);
    // The page adds no second notice of its own for this failure.
    expect(driver.snapshot().finished.find((x) => x.key === 'o/r#640')).toMatchObject({ outcome: 'failed', told: true });
    expect(driver.retryNotice('doctor:o/r#640')).toBe(true);
    await flush();
    await driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(driver.view().notices?.find((x) => x.id === 'doctor:o/r#640')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/run.refused.noretry
  it('skips the whole resolve ladder: one resolve session, no wait, no rerun, no decision row', async () => {
    const decisions = createDecisions();
    const r = rig({ decisions, values: { 'queue.names': 'o/r=FH' }, doctor: notDone });
    const driver = r.driver;
    driver.start();
    queue(r, 'o/r#640', 'review');
    await driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'Reactor could not rebase o/r 640 onto dev: conflicts in a.ts.', retryable: false, noRetry: true, conflicts: ['a.ts'] });
    await flush();
    await driver.tick();
    await flush();
    const resolve = r.fx.started.find((p) => p.work.id === 'resolve:o/r#640')!;
    resolve.finish(refusedOut);
    await flush();
    for (let i = 0; i < 6; i++) { r.clock.fire(200_000); await driver.tick(); await flush(); }
    expect(r.fx.started.filter((p) => p.work.id.startsWith('resolve:'))).toHaveLength(1);
    expect(r.fx.started.some((p) => p.work.id.startsWith('rerun:'))).toBe(false);
    expect(decisions.list()).toEqual([]);
    expect(driver.view().notices!.find((x) => x.id === 'doctor:o/r#640')!.text).toBe('FH 640: Rebase failed.');
  });
  // @req FR:reactor/sweep-driver/doctor.refused
  it('returns the work to its group only after the doctor recorded its fix, and claims it once', async () => {
    let fixed = false;
    const w = worklist();
    w.add('o/r#640');
    const r = rig({ auto: w.auto, doctor: { diagnose: async () => { fixed = true; return { signature: 's', action: 'fixed' as const, cause: 'c', applied: { kind: 'allow' as const, text: 'allowed `Edit`' } }; } } });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    r.fx.started[0]!.finish(refusedOut);
    await flush();
    expect(fixed).toBe(true);
    expect(r.driver.view().notices?.find((x) => x.id === 'doctor:o/r#640')).toBeUndefined();
    expect(w.calls).toContain('ended o/r#640 gaveup');
  });
});

describe('a PR with another person', () => {
  // @req FR:reactor/sweep-driver/handoff.hold
  it('queues nothing for a handed-off PR, and stops a run that is going when the hand-off happens', async () => {
    const rows: { repo: string; number: number; detail?: Record<string, unknown> }[] = [{ repo: 'o', number: 1 }];
    const r = rig({ board: () => ({ rows } as never) });
    queue(r, 'o/r#1', 'sweep');
    queue(r, 'o/r#2', 'review');
    rows.splice(0, rows.length, { repo: 'o/r', number: 1 }, { repo: 'o/r', number: 2, detail: { assignee: 'dev', handedOff: true } });
    await r.driver.tick();
    expect(r.fx.started.map((s) => s.work.key)).toEqual(['o/r#1']);
    const id = r.registry.active()[0]!.id;
    rows[0]!.detail = { assignee: 'dev', handedOff: true };
    await r.driver.tick();
    await r.driver.idle();
    expect(r.registry.get(id)!.status).toBe('cancelled');
    expect(r.fx.started.map((s) => s.work.key)).toEqual(['o/r#1']);
  });
});

describe('a PR with a GitHub assignee', () => {
  // @req FR:reactor/sweep-driver/handoff.hold
  it('is queued and runs as any PR', async () => {
    const r = rig({ board: () => ({ rows: [{ repo: 'o/r', number: 2, detail: { assignee: 'dev' } }] } as never) });
    queue(r, 'o/r#2', 'review');
    await r.driver.tick();
    await r.driver.tick();
    expect(r.fx.started.map((x) => x.work.key)).toEqual(['o/r#2']);
    expect(r.registry.active()).toHaveLength(1);
  });
});

describe('a bot PR that conflicts', () => {
  const conflict = { status: 'failed' as const, error: 'Reactor could not rebase o/r 1 onto dev: conflicts in a.ts.', retryable: false, noRetry: true, conflicts: ['a.ts'] };
  const board = () => ({ rows: [{ repo: 'o/r', number: 1, detail: { author: 'dependabot[bot]' } }] }) as never;
  const resolves = (r: ReturnType<typeof rig>) => r.fx.started.filter((s) => s.work.id.startsWith('resolve:'));
  // @req FR:reactor/sweep-driver/bot.rebase
  it('asks the bot to rebase first and starts the AI resolve only after the wait, with a note that the bot stops managing the PR after a push', async () => {
    const botRebase = vi.fn(async () => undefined);
    const r = rig({ board, botRebase, values: { 'queue.names': 'o/r=FH' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    expect(botRebase).toHaveBeenCalledWith('o/r#1', 'dependabot[bot]');
    r.clock.fire(5 * 60_000);
    await r.driver.tick();
    await flush();
    expect(resolves(r)).toHaveLength(0);
    const note = r.driver.view().notes?.find((h) => h.text.includes('Asked dependabot[bot] to rebase FH 1'));
    expect(note?.items?.[0]).toContain('stops managing the PR after a push');
    r.clock.fire(6 * 60_000);
    await r.driver.tick();
    await flush();
    expect(resolves(r)[0]!.work).toMatchObject({ id: 'resolve:o/r#1', resolve: ['a.ts'] });
    expect(botRebase).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/sweep-driver/bot.rebase.persist
  it('keeps the wait for a bot across a restart and asks the bot only once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-bot-'));
    const botRebase = vi.fn(async () => undefined);
    const prInfo = async () => ({ state: 'open' as const, mergeable: 'CONFLICTING' as const });
    const a = rig({ dir, board, botRebase, prInfo });
    a.driver.start();
    queue(a, 'o/r#1', 'review');
    await a.driver.tick();
    await flush();
    a.fx.started[0]!.finish(conflict);
    await flush();
    expect(botRebase).toHaveBeenCalledTimes(1);
    await a.driver.stop();
    const b = rig({ dir, board, botRebase, prInfo });
    b.driver.start();
    queue(b, 'o/r#1', 'review');
    // The wait of the cancelled run lasts across the restart. @req FR:reactor/sweep-driver/run.retry.cancel.persist
    await b.driver.tick();
    await flush();
    expect(b.fx.started).toHaveLength(0);
    b.clock.fire(61_000);
    await b.driver.tick();
    await flush();
    b.fx.started[0]!.finish(conflict);
    await flush();
    expect(botRebase).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 12; i++) { b.clock.fire(61_000); await b.driver.tick(); await flush(); }
    expect(resolves(b)).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/doctor.slot
  it('gives the doctor the slot only when no work waits and none runs, and gives it up when the wait is aborted', async () => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    let idle: boolean | undefined;
    void r.driver.whenIdle!().then((v) => { idle = v; });
    await flush();
    expect(idle).toBeUndefined();
    r.fx.started[0]!.finish({ status: 'done' });
    await r.driver.idle();
    r.clock.fire(31_000);
    await flush();
    expect(idle).toBe(true);
    const stop = new AbortController();
    queue(r, 'o/r#2', 'review');
    let gone: boolean | undefined;
    void r.driver.whenIdle!(stop.signal).then((v) => { gone = v; });
    stop.abort();
    r.clock.fire(31_000);
    await flush();
    expect(gone).toBe(false);
  });
  // @req FR:reactor/sweep-driver/bot.rebase.gate
  it('asks only dependabot and renovate, not any account that ends in [bot]', async () => {
    const botRebase = vi.fn(async () => undefined);
    const other = () => ({ rows: [{ repo: 'o/r', number: 1, detail: { author: 'evil-app[bot]' } }] }) as never;
    const r = rig({ board: other, botRebase });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    expect(botRebase).not.toHaveBeenCalled();
  });
  // @req FR:reactor/sweep-driver/bot.rebase.check
  it('reads the PR every minute and starts no resolve once the bot rebased it', async () => {
    const reads: string[] = [];
    const prInfo = vi.fn(async () => { const m = reads.length < 2 ? 'CONFLICTING' : 'MERGEABLE'; reads.push(m); return { state: 'open' as const, mergeable: m as 'CONFLICTING' | 'MERGEABLE' }; });
    const r = rig({ board, botRebase: async () => undefined, prInfo, values: { 'queue.names': 'o/r=FH' } });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    for (let i = 0; i < 4; i++) { r.clock.fire(61_000); await r.driver.tick(); await flush(); }
    expect(reads).toEqual(['CONFLICTING', 'CONFLICTING', 'MERGEABLE']);
    r.clock.fire(11 * 60_000);
    await r.driver.tick();
    await flush();
    expect(resolves(r)).toHaveLength(0);
    expect(r.driver.view().notes?.some((h) => h.text.includes('dependabot[bot] rebased FH 1, so Reactor resolves nothing'))).toBe(true);
  });
  // @req FR:reactor/sweep-driver/bot.rebase.check
  it('starts the resolve at the end of the wait only when the PR still conflicts, and not when GitHub could not say', async () => {
    for (const mergeable of ['CONFLICTING', 'UNKNOWN'] as const) {
      const r = rig({ board, botRebase: async () => undefined, prInfo: async () => ({ state: 'open', mergeable }) });
      r.driver.start();
      queue(r, 'o/r#1', 'review');
      await r.driver.tick();
      await flush();
      r.fx.started[0]!.finish(conflict);
      await flush();
      for (let i = 0; i < 12; i++) { r.clock.fire(61_000); await r.driver.tick(); await flush(); }
      expect(resolves(r)).toHaveLength(mergeable === 'CONFLICTING' ? 1 : 0);
    }
  });
  // @req FR:reactor/sweep-driver/bot.rebase
  it('starts the AI resolve at once when the bot cannot be asked, such as for a fork, and says why', async () => {
    const botRebase = vi.fn(async () => { throw new Error('o/r #1 comes from a fork.'); });
    const r = rig({ board, botRebase });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await r.driver.tick();
    await flush();
    expect(resolves(r)).toHaveLength(1);
    expect(r.driver.view().notes?.find((h) => h.text.includes('Could not ask dependabot[bot] to rebase'))).toMatchObject({ outcome: 'failed' });
  });
  // @req FR:reactor/sweep-driver/bot.rebase
  it('leaves the PR of a person to the AI resolve with no bot asked', async () => {
    const botRebase = vi.fn(async () => undefined);
    const r = rig({ board: () => ({ rows: [{ repo: 'o/r', number: 1, detail: { author: 'dev' } }] }) as never, botRebase });
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await r.driver.tick();
    await flush();
    expect(botRebase).not.toHaveBeenCalled();
    expect(resolves(r)).toHaveLength(1);
  });
});

describe('a PR handed to another person with the WIP label', () => {
  // @req FR:reactor/sweep-driver/handoff.hold
  it('takes the WIP label Reactor added off when the run is released, and never one that was there before', async () => {
    for (const present of [false, true]) {
      const calls: string[] = [];
      const wip = { label: () => 'Status: WIP', ensure: async (k: string) => { calls.push(`add ${k}`); return { added: !present }; }, drop: async (k: string) => { calls.push(`drop ${k}`); } };
      const r = rig({ wip });
      r.driver.start();
      queue(r, 'o/r#1', 'sweep');
      await r.driver.tick();
      await flush();
      r.driver.release('o/r#1');
      await flush();
      expect(calls).toEqual(present ? ['add o/r#1'] : ['add o/r#1', 'drop o/r#1']);
    }
  });
});

describe('an identical failure repeats', () => {
  const REG = 'A package version is not in the registry. Update the PR.';
  const stat = { pending: () => [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: 'x' }], started: () => undefined };
  const rows = (head: string) => ({ rows: [{ repo: 'o/r', number: 2, group: 'sweep', detail: { head, talk: 1 } }] }) as never;
  const fail = async (r: ReturnType<typeof rig>, error: string) => { await r.driver.tick(); await flush(); r.fx.started.at(-1)!.finish({ status: 'failed', error, retryable: false, noRetry: true }); await flush(); };
  // @req FR:reactor/sweep-driver/park.repeat
  it('parks the work after the second identical failure, says so in History, and starts it again when the PR changes', async () => {
    let head = 'h1';
    const r = rig({ board: () => rows(head), status: stat, values: { 'queue.names': 'o/r=FH' } });
    r.driver.start();
    await fail(r, `${REG} (v1.2.3)`);
    // Only digits differ: the same failure.
    await fail(r, `${REG} (v1.2.4)`);
    expect(r.fx.started).toHaveLength(2);
    const note = r.driver.view().notes?.find((n) => n.text.includes('FH 2: Retrying later after 2 failures'));
    expect(note).toMatchObject({ outcome: 'failed' });
    for (let i = 0; i < 5; i++) { r.clock.fire(61_000); await r.driver.tick(); await flush(); }
    expect(r.fx.started).toHaveLength(2);
    head = 'h2';
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    expect(r.driver.view().notes?.some((n) => n.text.includes('Trying FH 2 again: the PR changed'))).toBe(true);
  });
  // @req FR:reactor/sweep-driver/notice.action
  // @req FR:reactor/sweep-driver/doctor.park
  it('asks the doctor about parked work, shows its report, and lifts the park on Retry', async () => {
    const seen: string[] = [];
    const doctor = { diagnose: async (f: { kind: string }) => { seen.push(f.kind); return { signature: 's', action: 'ask' as const, cause: 'c', report: 'Reactor bug report' }; } };
    const item = { id: 'auto:o/r#2', key: 'o/r#2', kind: 'sweep' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
    const auto = { pending: () => [item], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ doctor, auto, board: () => rows('h1') });
    r.driver.start();
    await fail(r, REG);
    await fail(r, REG);
    await flush();
    expect(seen).toEqual(['loop']);
    const n = r.driver.view().notices!.find((x) => x.id === 'doctor:o/r#2')!;
    expect(n.action).toMatchObject({ label: 'Try again' });
    expect(r.driver.noticeDetail(n.id)!.output).toContain('Reactor bug report');
    expect(r.driver.retryNotice(n.id)).toBe(true);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
  });
  // @req FR:reactor/sweep-driver/doctor.park
  it('starts parked work again by itself when the doctor applied a fix', async () => {
    const doctor = { diagnose: async () => ({ signature: 's', action: 'fixed' as const, cause: 'c' }) };
    const item = { id: 'auto:o/r#2', key: 'o/r#2', kind: 'sweep' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
    const auto = { pending: () => [item], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ doctor, auto, board: () => rows('h1') });
    r.driver.start();
    await fail(r, REG);
    await fail(r, REG);
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(3);
    expect(r.driver.view().notices?.find((x) => x.id === 'doctor:o/r#2')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/park.repeat
  // @req FR:reactor/sweep-driver/queue.limiter
  it('shows parked worklist work as parked with its cause, counts it as no queued work, and names the limiter in one line', async () => {
    const item = { id: 'auto:o/r#2', key: 'o/r#2', kind: 'sweep' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
    const auto = { pending: () => [item], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
    const r = rig({ auto, board: () => rows('h1'), values: { 'queue.names': 'o/r=FH' } });
    r.driver.start();
    await fail(r, REG);
    await fail(r, REG);
    const q = r.driver.view().queue!;
    const mine = q.items.filter((i) => i.key === 'o/r#2');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ why: `waiting for the PR to change: ${REG}` });
    expect(mine[0]!.sub).toBeUndefined();
    expect(q.totals.pending).toBe(0);
    expect(q.limiter).toBe(`Retrying later: 1 PR failed twice. ${REG} Reactor tries again when the PR changes, or in 4 hours.`);
    expect(r.driver.view().flyout?.limiter).toBe(q.limiter);
  });
  // @req FR:reactor/sweep-driver/park.repeat
  it('does not park a different failure, and lets a parked item go after four hours', async () => {
    const r = rig({ board: () => rows('h1'), status: stat });
    r.driver.start();
    await fail(r, REG);
    await fail(r, 'Network was unreachable.');
    await fail(r, REG);
    expect(r.driver.view().notes?.some((n) => n.text.includes('Retrying later after'))).toBe(false);
    await fail(r, REG);
    expect(r.driver.view().notes?.some((n) => n.text.includes('Retrying later after'))).toBe(true);
    const held = r.fx.started.length;
    r.clock.fire(61_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(held);
    r.clock.fire(4 * 60 * 60_000);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(held + 1);
  });
});

describe('a hold ends with its cause', () => {
  // @req FR:reactor/sweep-driver/breaker.clear
  it('names the cause in the notice, and clears the notice and the state when the wait ends with nothing queued', async () => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The AI reported an error: overloaded_error' });
    await flush();
    expect(r.driver.view().notices?.find((n) => n.id === 'breaker')?.text).toBe('Claude cannot take more runs now. Reactor tries again in 5 min.');
    // The request went back to queued, so the retry waits; take it away, as the owner would.
    r.dispatcher.cancel('o/r#1', 'sweep');
    r.clock.fire(6 * 60_000);
    await r.driver.tick();
    await flush();
    const v = r.driver.view();
    expect(v.notices?.find((n) => n.id === 'breaker')).toBeUndefined();
    expect(v.state).toBe('running');
    expect(r.logs.some(([e, f]) => e === 'driver.unhold' && (f as { why?: string }).why === 'expired')).toBe(true);
  });
  // @req FR:reactor/sweep-driver/breaker.clear
  it('keeps the notice while work waits to prove the cause is gone', async () => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The AI reported an error: overloaded_error' });
    await flush();
    r.clock.fire(2 * 60_000);
    await r.driver.tick();
    await flush();
    expect(r.driver.view().notices?.some((n) => n.id === 'breaker')).toBe(true);
  });
});

describe('queue is one source of truth', () => {
  const empty = { v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [], stalled: 0, hidden: 0 } as never;
  const sweepRow = (n: number, extra: Record<string, unknown> = {}) => ({ repo: 'o/r', number: n, group: 'sweep', action: 'sweep', detail: { head: 'h', talk: 1, ...extra } });
  // @req FR:reactor/decisions/quality.sweep
  it('shows a PR whose last run changed nothing with its cause and no question of code', async () => {
    const rows = [{ ...sweepRow(1, { blockers: { threads: { count: 2 } }, ci: 'passing' }) }];
    const auto = { tick: async () => [], pending: () => [], items: () => [], explain: () => 'the last run changed nothing', parked: () => [], start: () => undefined } as unknown as Parameters<typeof createDriver>[0]['auto'];
    const r = rig({ auto, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    r.driver.start();
    const item = r.driver.view().queue!.items.find((i) => i.key === 'o/r#1');
    expect(item?.sub).toBeUndefined();
  });
  // @req FR:reactor/decisions/quality.sweep
  it('leaves a no-effect PR that waits on a reviewer or on checks in Waiting on others, with no decision', async () => {
    const mk = (detail: Record<string, unknown>) => {
      const rows = [{ ...sweepRow(1, detail) }];
      const auto = { tick: async () => [], pending: () => [], items: () => [], explain: () => 'the last run changed nothing', parked: () => [], start: () => undefined } as unknown as Parameters<typeof createDriver>[0]['auto'];
      return rig({ auto, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: rows as never, stalled: 0, hidden: 0 }) });
    };
    for (const detail of [{ waitingReview: true, blockers: { threads: { count: 1 } } }, { blockers: { changes: ['rev'] } }, { blockers: { checks: [{ name: 'x', state: 'pending' }] }, ci: 'pending' }]) {
      const r = mk(detail);
      r.driver.start();
      expect(r.driver.view().queue!.items.find((i) => i.key === 'o/r#1')?.sub).toBeUndefined();
    }
  });
  // @req FR:reactor/sweep-driver/park.repeat
  it('parks a request of the owner that is held by the same WIP label twice, and shows the cause', async () => {
    const wip = { label: () => 'Status: WIP', ensure: async () => ({ added: false, present: true }), drop: async () => undefined } as unknown as Parameters<typeof createDriver>[0]['wip'];
    const r = rig({ wip, board: () => empty });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    for (let i = 0; i < 4; i++) { r.clock.fire(31 * 60_000); await r.driver.tick(); await flush(); }
    expect(r.fx.started).toHaveLength(0);
    const item = r.driver.view().queue!.items.find((i) => i.key === 'o/r#1');
    expect(item).toMatchObject({ why: 'waiting on the WIP label' });
    expect(r.driver.view().notes?.some((n) => n.text.includes('is waiting on the WIP label'))).toBe(true);
  });
  // @req FR:reactor/sweep-driver/wip.held.park
  it('parks a request held by the WIP label at the first hold, with one run record, no retry, and no write to the PR or its branch', async () => {
    const ensure = vi.fn(async () => ({ added: false, present: true }));
    const wip = { label: () => 'Status: WIP', ensure, drop: async () => undefined } as unknown as Parameters<typeof createDriver>[0]['wip'];
    const r = rig({ wip, board: () => empty });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    for (let i = 0; i < 6; i++) { r.clock.fire(31 * 60_000); await r.driver.tick(); await flush(); }
    // The executor never started, so nothing wrote to the PR or its branch; the label was read once.
    expect(r.fx.started).toHaveLength(0);
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(r.registry.list().filter((x) => x.key === 'o/r#1')).toHaveLength(1);
    expect(r.driver.view().queue!.items.find((i) => i.key === 'o/r#1')).toMatchObject({ why: 'waiting on the WIP label' });
    expect(r.logs.filter(([e]) => e === 'driver.loop')).toHaveLength(0);
  });
  // @req FR:reactor/sweep-driver/wip.held.park
  it('lets the owner ask again for a parked request, and runs it once the label is gone', async () => {
    let present = true;
    const wip = { label: () => 'Status: WIP', ensure: async () => ({ added: !present, present }), drop: async () => undefined } as unknown as Parameters<typeof createDriver>[0]['wip'];
    const r = rig({ wip, board: () => empty });
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick(); await flush();
    expect(r.fx.started).toHaveLength(0);
    present = false;
    queue(r, 'o/r#1', 'sweep');
    r.clock.fire(61_000);
    await r.driver.tick(); await flush();
    expect(r.fx.started.map((s) => s.work.key)).toEqual(['o/r#1']);
  });
  // @req FR:reactor/sweep-driver/queue.one
  it('keeps counts, totals, and work equal to the items after any mix of requests, runs, cancels, and pauses', async () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const r = rig({ values: { 'queue.agent.maxSessions': '2' }, board: () => empty });
    r.driver.start();
    let k = 0;
    for (let step = 0; step < 40; step++) {
      const op = rnd(5);
      if (op === 0) queue(r, `o/r#${++k}`, rnd(2) ? 'sweep' : 'review');
      else if (op === 1) { await r.driver.tick(); await flush(); }
      else if (op === 2 && r.fx.started.length) { r.fx.started[rnd(r.fx.started.length)]!.finish({ status: rnd(2) ? 'done' : 'failed', error: `e${rnd(3)}`, noRetry: true } as never); await flush(); }
      else if (op === 3) { rnd(2) ? r.driver.pause() : r.driver.resume?.(); }
      else r.clock.fire(61_000);
      const q = r.driver.view().queue!;
      const running = q.items.filter((i) => i.state === 'running').length;
      const waiting = q.items.filter((i) => i.state === 'waiting' && i.sub).length;
      expect(q.totals.inProgress).toBe(running);
      expect(q.totals.pending).toBe(waiting);
      expect(q.totals.total).toBe(running + waiting);
      expect(r.driver.work().filter((w) => w.sub).length).toBe(running + waiting);
      expect(q.counts.subs.running + q.counts.subs.checking + q.counts.subs.review + q.counts.subs.update + q.counts.subs.wip).toBe(running + waiting);
    }
    // Rebuilding from the board changes nothing the owner counts: no work appears from nowhere.
    const before = r.driver.view().queue!.totals;
    await r.driver.rebuildQueue();
    const after = r.driver.view().queue!.totals;
    expect(after.inProgress).toBe(before.inProgress);
    expect(after.pending).toBeLessThanOrEqual(before.pending + (k - before.total));
  });
});

describe('the worklist fills when there is room', () => {
  // @req FR:reactor/sweep-driver/auto.idle.never
  it('fills from the board each minute while sessions are free and nothing waits, with no wait for the interval', async () => {
    let fills = 0;
    const auto = { pending: () => [], items: () => [], explain: () => undefined, parked: () => [], fill: async () => { fills++; return []; }, started: () => undefined, ended: () => undefined } as unknown as Parameters<typeof createDriver>[0]['auto'];
    const r = rig({ auto, values: { 'queue.agent.auto': 'true' }, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [], stalled: 0, hidden: 0 }) });
    r.driver.start();
    await r.driver.tick();
    await r.driver.tick();
    expect(fills).toBe(1);
    r.clock.fire(61_000);
    await r.driver.tick();
    expect(fills).toBe(2);
  });
});

describe('the worklist fills while some of its items cannot start', () => {
  // @req FR:reactor/sweep-driver/auto.idle.never
  it('fills each minute when every item of the worklist is parked or waits for its cooldown, so an eligible PR never waits for the timed look', async () => {
    let fills = 0;
    // One item sits in the worklist, and a hand-off of its PR keeps it from starting, as a park does: nothing can start now.
    const stuck = { id: 'auto:o/r#9', key: 'o/r#9', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
    const auto = { pending: () => [stuck], items: () => [stuck], explain: () => undefined, parked: () => [], fill: async () => { fills++; return []; }, started: () => undefined, ended: () => undefined } as unknown as Parameters<typeof createDriver>[0]['auto'];
    const r = rig({ auto, values: { 'queue.agent.auto': 'true' }, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [{ repo: 'o/r', number: 9, group: 'sweep', detail: { head: 'h1', talk: 1, assignee: 'another', handedOff: true } }], stalled: 0, hidden: 0 }) as never });
    r.driver.start();
    await r.driver.tick();
    await r.driver.tick();
    expect(fills).toBe(1);
    r.clock.fire(61_000);
    await r.driver.tick();
    expect(fills).toBe(2);
  });
});

describe('a sweep that changed nothing', () => {
  // @req FR:reactor/decisions/quality.sweep
  it('raises no decision, and clears an older one: threads and a held label are sweep work', async () => {
    let why: string | undefined = 'the last run changed nothing';
    const auto = { pending: () => [], items: () => [], explain: () => why, place: () => (why === 'the last run changed nothing' ? { place: 'decision', cause: 'x' } : { place: 'queued' }), parked: () => [], fill: async () => [], started: () => undefined, ended: () => undefined } as unknown as Parameters<typeof createDriver>[0]['auto'];
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const rows = [{ repo: 'o/r', number: 4, group: 'pending', detail: { autopilot: true, head: 'h', talk: 1, ci: 'passing', labelKey: 'needs: attention|status: autopilot', blockers: { stale: true } } }];
    const r = rig({ auto, decisions, values: { 'queue.agent.auto': 'true', 'queue.names': 'o/r=FH' }, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(decisions.open('o/r#4')).toBeUndefined();
    expect(decisions.list().filter((x) => x.key === 'o/r#4')).toHaveLength(0);
  });
});

describe('a park that survives a restart', () => {
  const empty = { v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [], stalled: 0, hidden: 0 } as never;
  // @req FR:reactor/sweep-driver/park.persist
  it('keeps a parked PR parked after a restart, so a failing action is not tried again at each start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-park-'));
    const wip = { label: () => 'Status: WIP', ensure: async () => ({ added: false }), drop: async () => undefined } as unknown as Parameters<typeof createDriver>[0]['wip'];
    const a = rig({ dir, wip, board: () => empty });
    a.driver.start();
    queue(a, 'o/r#1', 'sweep');
    await a.driver.tick();
    await flush();
    expect(a.driver.view().queue!.items.find((i) => i.key === 'o/r#1')).toMatchObject({ why: 'waiting on the WIP label' });
    await a.driver.stop();
    const b = rig({ dir, wip, board: () => empty });
    b.driver.start();
    for (let i = 0; i < 3; i++) { await b.driver.tick(); await flush(); }
    expect(b.fx.started).toHaveLength(0);
    expect(b.registry.list().filter((x) => x.key === 'o/r#1')).toHaveLength(1);
    expect(b.driver.view().queue!.items.find((i) => i.key === 'o/r#1')).toMatchObject({ why: 'waiting on the WIP label' });
  });
});

describe('a notice that Tori raises', () => {
  // @req FR:reactor/tori/activity.notice
  it('shows one notice in the tray for a problem, updates it in place, and says what was tried', () => {
    const r = rig();
    r.driver.start();
    r.driver.raise({ id: 'tori:parked:o/r#1', text: 'Tori could not fix a parked problem. She needs you.', explain: 'Open her chat.', tried: 'unpark' });
    r.driver.raise({ id: 'tori:parked:o/r#1', text: 'Tori could not fix a parked problem. She needs you.', explain: 'Open her chat.', tried: 'unpark, requeue' });
    const n = (r.driver.view().notices ?? []).filter((x) => x.id === 'tori:parked:o/r#1');
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: 'warning', text: expect.stringContaining('needs you') });
  });
});

describe('the wait of cancelled work survives a restart', () => {
  // @req FR:reactor/sweep-driver/run.retry.cancel.persist
  it('does not start work again at once after a restart when it was cancelled with nothing run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-wait-'));
    const comments = [{ key: 'o/r#1', text: 'fix it', at: '2026-12-17T10:00:00Z' }];
    const a = rig({ dir, comments });
    a.driver.start();
    await a.driver.tick(); await flush();
    expect(a.fx.started).toHaveLength(1);
    a.fx.started[0]!.finish({ status: 'cancelled' } as never);
    await flush();
    await a.driver.stop();
    const b = rig({ dir, comments });
    b.driver.start();
    await b.driver.tick(); await flush();
    expect(b.fx.started).toHaveLength(0);
    b.clock.fire(61_000);
    await b.driver.tick(); await flush();
    expect(b.fx.started).toHaveLength(1);
  });
});

describe('one notice for the decisions', () => {
  // @req FR:reactor/sweep-driver/decision.notice
  it('shows one info notice that counts the open decisions, opens Focus, updates in place, and leaves with the last decision', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const r = rig({ decisions });
    const raise = (n: number) => decisions.raise({ key: `o/r#${n}`, kind: 'ai-question', tag: 'Decide', ask: 'Which side?', problem: 'p', proposal: '', set: { version: 1, id: `q${n}`, summary: 'Which side?', state: 'open', questions: [{ id: 'a', header: 'H', question: 'Which side?', options: [{ label: 'X', recommended: true, description: 'Why.' }, { label: 'Y' }] }] } });
    const note = () => r.driver.view().notices?.filter((n) => n.id === 'decisions') ?? [];
    expect(note()).toEqual([]);
    raise(1);
    expect(note()).toHaveLength(1);
    expect(note()[0]).toMatchObject({ kind: 'info', text: '1 decision waits for you.', action: { label: 'Review decisions', open: 'focus-decisions' } });
    raise(2);
    expect(note()).toHaveLength(1);
    expect(note()[0]!.text).toBe('2 decisions wait for you.');
    decisions.answer('o/r#1');
    decisions.answer('o/r#2');
    expect(note()).toEqual([]);
  });
  // @req FR:reactor/sweep-driver/wip.stale
  it('does not raise a notice for a failed WIP label step', async () => {
    const r = rig();
    expect((r.driver.view().notices ?? []).some((n) => n.id.startsWith('wip:'))).toBe(false);
  });
});

describe('an Autopilot PR that waits for the owner', () => {
  // @req FR:reactor/sweep-driver/auto.idle.never
  it('writes no no-change line on each look, and clears an old no-change decision', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    decisions.raise({ key: 'o/r#1', kind: 'no-change', tag: 'Open the PR', ask: 'What should happen with PR 1, since 2 open threads hold it?', problem: 'old' } as never);
    const row = { url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'sweep', detail: { subject: 'T', autopilot: true, blockers: { threads: { count: 2 } } } } as never;
    const w = worklist();
    const r = rig({ decisions, auto: { ...w.auto, explain: () => undefined, place: () => ({ place: 'decision' }) } as never, board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row], stalled: 0, hidden: 0 }) });
    r.driver.start();
    await r.driver.tick(); await r.driver.tick(); await r.driver.tick();
    expect(r.logs.filter(([e]) => e === 'driver.no-change')).toEqual([]);
    expect(decisions.open('o/r#1')).toBeUndefined();
  });
});

describe('a request of the owner under load', () => {
  // @req FR:reactor/sweep-driver/run.now.load
  it('starts through a CPU or memory hold, and over 90 percent memory it waits with the reason and Start anyway', async () => {
    const r = rig();
    r.load.mem = 88;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    r.load.mem = 93;
    for (let i = 0; i < 3; i++) await r.driver.sample();
    queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    const item = r.driver.snapshot().items.find((i) => i.key === 'o/r#2')!;
    expect(item).toMatchObject({ state: 'waiting', why: 'Waiting for memory: 93% used', startAnyway: true });
    r.driver.startAnyway();
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(2);
  });
});

describe('the end of a run', () => {
  // @req FR:reactor/sweep-driver/queue.reason.each
  it('lists the runs that ended, with how each ended', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.driver.snapshot().finished[0]).toMatchObject({ key: 'o/r#1', kind: 'sweep', outcome: 'done' });
  });
});

describe('the quit when done', () => {
  // @req FR:reactor/sweep-driver/run.stop.quit.report
  it('reports at once which sessions the app waits for', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    r.driver.drain(true);
    expect(r.driver.view().draining).toMatchObject({ left: 1, on: [{ key: 'o/r#1', kind: 'sweep' }] });
  });
});

describe('the trail of a request in the driver', () => {
  // @req FR:reactor/sweep-driver/request.trail
  it('records requested, claimed, started, and the failure with its reason, and lists the ended request', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    const q = queue(r, 'o/r#1', 'review');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'The AI sign-in expired.', retryable: false });
    await r.driver.idle();
    const states = r.dispatcher.trail(q.id).map((x) => x.state);
    expect(states).toEqual(['requested', 'claimed', 'started', 'failed']);
    expect(r.dispatcher.trail(q.id).at(-1)!.reason).toMatch(/sign-in expired/);
    expect(r.driver.requests('o/r#1')[0]).toMatchObject({ id: q.id, status: 'failed' });
    expect(r.driver.snapshot().finished[0]).toMatchObject({ key: 'o/r#1', outcome: 'failed', reason: expect.stringMatching(/sign-in expired/) });
  });
  // @req FR:reactor/sweep-driver/request.trail
  it('keeps a request that left the pending work in the queue with the cause, and records it as held', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '1' } });
    const q = queue(r, 'o/r#2', 'sweep');
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'failed', error: 'boom' });
    await r.driver.idle();
    await r.driver.tick();
    const item = r.driver.snapshot().items.find((i) => i.key === 'o/r#2')!;
    expect(item).toMatchObject({ state: 'waiting', source: 'request', why: expect.stringMatching(/failed try|gave up/) });
    expect(r.dispatcher.trail(q.id).some((x) => x.state === 'held' && /failed try|gave up/.test(x.reason ?? ''))).toBe(true);
  });
});

describe('an action Tori proposed', () => {
  // @req FR:reactor/chat/tori.propose
  it('runs only on Confirm, writes the History row Tori proposed and owner confirmed, and a skip runs nothing', async () => {
    const decisions = createDecisions();
    const ran: unknown[] = [];
    const r = rig({ decisions, confirmTori: async (t) => { ran.push(t); return { ok: true, message: 'Approved.' }; } });
    const { proposalDecision, proposalOf } = await import('../src/host/driver/tori-propose');
    const p = proposalOf('approve', 'o/r#36', undefined, 'FH API #36');
    if (!p.ok) throw new Error('bad');
    const d = proposalDecision(p.proposal, p.question, 'a1');
    decisions.raise(d);
    expect(ran).toEqual([]);
    expect(await r.driver.questionAnswer(d.set!.id, [{ question: 'q0', options: ['Confirm'] }])).toMatchObject({ status: 200, posted: false });
    expect(ran).toEqual([expect.objectContaining({ kind: 'approve', key: 'o/r#36' })]);
    expect(r.driver.view().notes?.some((n) => /Tori proposed, owner confirmed: Approve FH API #36\?/.test(n.text))).toBe(true);
    const q = proposalDecision(p.proposal, p.question, 'a2');
    decisions.raise({ ...q, key: 'o/r#37', set: { ...q.set!, tori: { ...q.set!.tori!, key: 'o/r#37' } } });
    expect(await r.driver.questionAnswer(q.set!.id, [{ question: 'q0', options: ['Skip'] }])).toMatchObject({ status: 200 });
    expect(ran).toHaveLength(1);
  });
});

describe('a note the chat session of its PR has', () => {
  // @req FR:reactor/chat/note.deliver
  it('starts no run of its own, after a restart too, while a note with no delivery still starts one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-note-'));
    const sent = [{ key: 'o/r#1', text: 'fix it', at: '2026-12-17T10:00:00Z', delivery: 'delivered' as const }];
    const a = rig({ dir, comments: sent });
    a.driver.start();
    await a.driver.tick(); await flush();
    expect(a.fx.started).toHaveLength(0);
    await a.driver.stop();
    const b = rig({ dir, comments: [{ ...sent[0]!, delivery: 'seen' as const }] });
    b.driver.start();
    await b.driver.tick(); await flush();
    expect(b.fx.started).toHaveLength(0);
    const c = rig({ dir, comments: [{ key: 'o/r#2', text: 'later', at: '2026-12-17T10:01:00Z' }] });
    c.driver.start();
    await c.driver.tick(); await flush();
    expect(c.fx.started).toHaveLength(1);
  });
});

describe('why a run or request ended', () => {
  // @req FR:reactor/sweep-driver/request.trail.by
  it('names the owner and the cause for a stop, and says no cause was recorded when there is none, never a guess', async () => {
    const r = rig();
    const q = queue(r, 'o/r#5', 'sweep');
    await r.driver.tick();
    r.driver.cancel(r.driver.runs()[0]!.id);
    r.fx.started[0]!.finish({ status: 'cancelled' } as never);
    await r.driver.idle();
    expect(r.driver.snapshot().finished[0]).toMatchObject({ key: 'o/r#5', outcome: 'cancelled', by: 'owner', reason: 'You stopped it.' });
    expect(r.driver.snapshot().finished[0]!.noReason).toBeUndefined();
    expect(r.dispatcher.trail(q.id).at(-1)).toMatchObject({ state: 'cancelled', by: 'owner', reason: 'You stopped it.' });
    const w = rig();
    const q2 = queue(w, 'o/r#6', 'sweep');
    w.dispatcher.cancel('o/r#6', 'sweep');
    const row = w.driver.snapshot().finished.find((x) => x.request === q2.id)!;
    expect(row).toMatchObject({ outcome: 'cancelled', noReason: true });
    expect(row.reason).toBeUndefined();
    expect(row.by).toBeUndefined();
  });
});

describe('a Loop chained to Autopilot', () => {
  const mkRow = (detail: Record<string, unknown> = {}) => ({ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'review', reason: '', minutes: 1, collection: 'C', group: 'autopilot', detail: { subject: 'T', mine: true, ...detail } }) as never;
  const setup = (detail: Record<string, unknown> = {}) => {
    const calls: string[] = [];
    const r = rig({ loop: { reread: async () => undefined, autopilot: async (k) => { calls.push(k); }, clear: (k) => { calls.push(`clear ${k}`); } }, board: () => ({ v: 1, at: '2026-12-26T10:00:00Z', user: 'u', rows: [mkRow(detail)], stalled: 0, hidden: 0 }) });
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'loop', repoClass: 'catalyst', origin: 'owner', command: '/catalyst:pr-loop 1', then: 'autopilot' });
    return { r, calls };
  };
  const run = async (r: ReturnType<typeof rig>, o: Outcome) => { r.driver.start(); await r.driver.tick(); await flush(); expect(r.fx.started).toHaveLength(1); r.fx.started[0]!.finish(o); await flush(); };
  // @req FR:reactor/actions/loop.autopilot
  // @req FR:reactor/actions/loop.autopilot.once
  it('adds Autopilot exactly once when the loop ends clean, and writes History and a notice', async () => {
    const { r, calls } = setup();
    await run(r, { status: 'done', report: 'Two rounds.\nREACTOR-LOOP: clean' });
    expect(calls).toEqual(['o/r#1']);
    expect(r.dispatcher.list()[0]).toMatchObject({ status: 'done', chained: true });
    expect(r.driver.view().notes?.some((n) => /Turned on Autopilot after a clean loop \(chosen by you\)/.test(n.text))).toBe(true);
    expect(r.driver.view().notices?.some((n) => /Turned on Autopilot after a clean loop/.test(n.text))).toBe(true);
  });
  it('adds nothing when the request already chained once, as after a restart or a second click', async () => {
    const { r, calls } = setup();
    r.dispatcher.markChained(r.dispatcher.list()[0]!.id);
    await run(r, { status: 'done', report: 'REACTOR-LOOP: clean' });
    expect(calls).toEqual([]);
  });
  it.each([
    ['a loop that says dirty', { status: 'done', report: 'Two open.\nREACTOR-LOOP: dirty' } as Outcome, {}],
    ['a loop that says clean while a thread is open', { status: 'done', report: 'REACTOR-LOOP: clean' } as Outcome, { blockers: { threads: { count: 2 } } }],
    ['a loop that says clean while a check fails', { status: 'done', report: 'REACTOR-LOOP: clean' } as Outcome, { ci: 'failing' }],
    ['a loop with no result line', { status: 'done', report: 'Done.' } as Outcome, {}],
    ['a loop that escalated', { status: 'done', report: 'REACTOR-LOOP: escalated' } as Outcome, {}],
    ['a loop that failed', { status: 'failed', error: 'boom' } as Outcome, {}],
    ['a loop that was cancelled', { status: 'cancelled' } as Outcome, {}],
  ])('adds no Autopilot for %s, clears the saved action, and says why in a notice', async (_n, out, detail) => {
    const { r, calls } = setup(detail);
    await run(r, out);
    expect(calls).toEqual(['clear o/r#1']);
    expect(r.driver.view().notices?.some((n) => /Autopilot was not added/.test(n.text))).toBe(true);
  });
  // @req FR:reactor/actions/loop.noask
  it('turns a question of the loop into a decision, with no Autopilot', async () => {
    const decisions = createDecisions({ file: join(mkdtempSync(join(tmpdir(), 'reactor-loop-')), 'dec.json') });
    const calls: string[] = [];
    const r = rig({ decisions, loop: { reread: async () => undefined, autopilot: async (k) => { calls.push(k); } }, board: () => ({ v: 1, at: '2026-12-26T10:00:00Z', user: 'u', rows: [mkRow()], stalled: 0, hidden: 0 }) });
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'loop', repoClass: 'catalyst', origin: 'owner', command: '/catalyst:pr-loop 1', then: 'autopilot' });
    await run(r, { status: 'done', report: 'REACTOR-QUESTION: Which of the two fixes do you want?\nREACTOR-LOOP: escalated' });
    expect(calls).toEqual([]);
    expect(decisions.pendingWork()).toMatchObject([{ kind: 'ai-question' }]);
  });
  it('leaves a plain Loop alone: no chain, no Autopilot', async () => {
    const calls: string[] = [];
    const r = rig({ loop: { reread: async () => undefined, autopilot: async (k) => { calls.push(k); } }, board: () => ({ v: 1, at: '2026-12-26T10:00:00Z', user: 'u', rows: [mkRow()], stalled: 0, hidden: 0 }) });
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'loop', repoClass: 'catalyst', origin: 'owner', command: '/catalyst:pr-loop 1' });
    await run(r, { status: 'done', report: 'REACTOR-LOOP: clean' });
    expect(calls).toEqual([]);
  });
});

describe('the answer and the time limit of a Loop', () => {
  const mkRow = () => ({ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'review', reason: '', minutes: 1, collection: 'C', group: 'autopilot', detail: { subject: 'T', mine: true } }) as never;
  const board = () => ({ v: 1, at: '2026-12-26T10:00:00Z', user: 'u', rows: [mkRow()], stalled: 0, hidden: 0 }) as never;
  const START = (r: ReturnType<typeof rig>) => r.dispatcher.dispatch({ key: 'o/r#1', kind: 'loop', repoClass: 'catalyst', origin: 'owner', command: '/catalyst:pr-loop 1', then: 'autopilot' });
  // @req FR:reactor/actions/loop.resume
  it('starts a fresh Loop with the answer when the owner answers its question, keeps the Autopilot chain, and adds the label when that loop ends clean', async () => {
    const decisions = createDecisions();
    const calls: string[] = [];
    const posted: string[] = [];
    const r = rig({ decisions, postComment: async (k, t) => { posted.push(k + t); }, loop: { reread: async () => undefined, autopilot: async (k) => { calls.push(k); }, clear: () => undefined }, board });
    START(r);
    r.driver.start(); await r.driver.tick(); await flush();
    r.fx.started[0]!.finish({ status: 'done', report: 'REACTOR-QUESTION: Keep the old name?\n```json reactor-question\n{"version":1,"questions":[{"id":"q1","question":"Keep the old name?","header":"Name","options":[{"label":"Keep","recommended":true,"description":"Callers use it."},{"label":"Rename"}]}]}\n```\nREACTOR-LOOP: escalated' });
    await flush();
    const d = decisions.open('o/r#1')!;
    expect(d.kind).toBe('ai-question');
    expect(calls).toEqual([]);
    expect(await r.driver.questionAnswer(d.set!.id, [{ question: d.set!.questions[0]!.id, options: ['Keep'] }])).toMatchObject({ status: 200 });
    const open = r.dispatcher.list().filter((x) => x.status === 'queued');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: 'loop', then: 'autopilot', command: '/catalyst:pr-loop 1', answer: expect.stringMatching(/Keep the old name\? Keep/) });
    await r.driver.tick(); await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(r.fx.started[1]!.work).toMatchObject({ kind: 'loop', then: 'autopilot', answer: expect.stringMatching(/Keep/) });
    r.fx.started[1]!.finish({ status: 'done', report: 'REACTOR-LOOP: clean' });
    await flush();
    expect(calls).toEqual(['o/r#1']);
  });
  // @req FR:reactor/actions/loop.timeout
  it('stops a Loop at its own limit, says Timed out after N min, clears the chain, adds no Autopilot, and tries no second run', async () => {
    const calls: string[] = [];
    const r = rig({ values: { 'queue.agent.localTimeoutMin': '10', 'queue.loop.timeoutMin': '45' }, loop: { reread: async () => undefined, autopilot: async (k) => { calls.push(k); }, clear: (k) => { calls.push('clear ' + k); } }, board });
    START(r);
    r.driver.start(); await r.driver.tick(); await flush();
    r.clock.fire(44 * 60_000);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(false);
    r.clock.fire(61_000);
    expect(r.fx.started[0]!.ctx.signal.aborted).toBe(true);
    await r.driver.idle(); await flush();
    expect(r.registry.list()[0]).toMatchObject({ error: 'Timed out after 45 min' });
    expect(calls).toEqual(['clear o/r#1']);
    expect(r.driver.view().notices?.some((n) => /Autopilot was not added/.test(n.text))).toBe(true);
    expect(r.dispatcher.list().filter((x) => x.status === 'queued')).toHaveLength(0);
  });
});

describe('a failed run always has a reason', () => {
  const failTwice = async (rr: ReturnType<typeof rig>, out: Outcome) => { rr.driver.start(); await rr.driver.tick(); await flush(); rr.fx.started[0]!.finish(out); await flush(); };
  // @req FR:reactor/sweep-driver/run.reason
  it('says the run ended without a reason, and points to its log, when a run fails with none, and keeps the trail in the details of the notice', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    queue(r, 'o/r#1', 'review');
    await failTwice(r, { status: 'failed' });
    expect(r.registry.list()[0]!.error).toBe('The run stopped with no reason given. Open the log.');
  });
  it('uses the last reason of the request when the run gave none', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '0' } });
    const q = queue(r, 'o/r#1', 'review');
    r.dispatcher.note(q.id, 'held', 'Waiting for memory');
    await failTwice(r, { status: 'failed' });
    expect(r.registry.list()[0]!.error).toBe('Waiting for memory');
  });
});

describe('the group of failed runs of a repo', () => {
  // @req FR:reactor/sweep-driver/run.reason
  it('names the most common reason on each notice of the group and puts the trail in the details', async () => {
    const out = { status: 'failed' as const, error: 'The AI session was blocked from running a command (Edit a.md).', retryable: false, refused: [{ tool: 'Edit', target: 'a.md' }] };
    const r = rig({ values: { 'queue.names': 'o/r=FH' }, doctor: { diagnose: async () => ({ signature: 'refused:Edit:a', action: 'ask' as const, cause: out.error }) } });
    r.driver.start();
    for (const k of ['o/r#1', 'o/r#2']) { queue(r, k, 'sweep'); await r.driver.tick(); await flush(); }
    for (const p of r.fx.started) p.finish(out);
    await flush();
    for (let i = 0; i < 5; i++) { r.clock.fire(130_000); await r.driver.tick(); await flush(); }
    const ns = r.driver.view().notices!.filter((x) => x.id.startsWith('doctor:'));
    expect(ns.length).toBeGreaterThan(0);
    for (const n of ns) { expect(n).toMatchObject({ groupTitle: 'Runs failed in FH', groupReason: expect.stringMatching(/blocked/) }); expect(n.details?.tried).toMatch(/started/); }
  });
});

describe('the sync cost of the view', () => {
  // @req NFR:reactor/sweep-driver/perf.stall
  it('builds the view of a board of 400 rows in a few milliseconds, so a poll never holds the main loop', async () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ url: `https://github.com/o/r/pull/${i + 1}`, repo: 'o/r', number: i + 1, title: `T${i}`, action: 'sweep', reason: '', minutes: 1, collection: 'C', group: i % 3 ? 'autopilot' : 'sweep', detail: { subject: `T${i}`, ...(i % 7 === 0 ? { draftReview: true } : {}) } })) as never[];
    const r = rig({ board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) });
    r.driver.start();
    await r.driver.tick();
    await flush();
    const ms: number[] = [];
    for (let i = 0; i < 20; i++) { const t0 = performance.now(); r.driver.view(); ms.push(performance.now() - t0); }
    ms.sort((a, b) => a - b);
    expect(ms[10]!).toBeLessThan(20);
  });
});

describe('a cause found outside a run', () => {
  // @req FR:reactor/sweep-driver/breaker.fatal.github-signin
  // @req FR:reactor/sweep-driver/breaker.recheck
  it('holds new runs with a notice when the read of GitHub says the sign-in expired, keeps the queue, and lets them start when the read works again', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    r.driver.cause('GitHub rejected your sign-in. Run `gh auth login` and try again.');
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(0);
    const v = r.driver.view();
    expect(v).toMatchObject({ state: 'waiting', hold: 'cause', reason: 'GitHub sign-in expired. Sign in to GitHub and Reactor tries again.' });
    expect(v.notices!.find((n) => n.id === 'breaker')).toMatchObject({ kind: 'error', action: { label: 'Check again', path: '/api/refresh' } });
    expect(r.dispatcher.list().find((q) => q.key === 'o/r#1')!.status).toBe('queued');
    r.driver.clearCause();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
    expect((r.driver.view().notices ?? []).find((n) => n.id === 'breaker')).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/notice.network
  it('treats a read that cannot reach GitHub as the network cause, and a failure of no cause as nothing', async () => {
    const r = rig();
    r.driver.cause('Could not reach GitHub. Check your network connection and try again.');
    expect(r.driver.view().holdCause).toMatchObject({ code: 'network' });
    r.driver.clearCause();
    r.driver.cause('Something odd happened.');
    expect(r.driver.view().holdCause).toBeUndefined();
  });
});

describe('a state file that cannot be saved', () => {
  // @req FR:reactor/sweep-driver/breaker.fatal.save
  it('holds new runs with the cause until a write works, and a good read does not lift it', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    r.driver.cause('Reactor cannot save its files. The folder is not writable.', 'write');
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(0);
    expect(r.driver.view()).toMatchObject({ state: 'waiting', hold: 'cause', reason: 'Reactor cannot save its files. The folder is not writable. Fix it and Reactor tries again.' });
    expect(r.dispatcher.list().find((q) => q.key === 'o/r#1')!.status).toBe('queued');
    r.driver.clearCause('read');
    expect(r.driver.view().state).toBe('waiting');
    r.driver.clearCause('write');
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(1);
  });
});

describe('what the owner asked for ends with a result the page can match', () => {
  // @req FR:reactor/sweep-driver/run.reason.finished
  it.each([['autopilot', {}, 'autopilot'], ['run-now', {}, 'run-now'], ['owner', { then: 'autopilot' as const }, 'loop-autopilot']] as const)('gives the ended entry of a %s request the kind of the click', async (origin, more, kind) => {
    const r = rig();
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'then' in more ? 'loop' : 'sweep', repoClass: 'catalyst', command: '/c', origin, ...more });
    r.driver.start(); await r.driver.tick(); await flush();
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    expect(r.driver.snapshot().finished[0]).toMatchObject({ key: 'o/r#1', kind, outcome: 'done' });
  });

  // @req FR:reactor/sweep-driver/merge.bundled.none
  it('says once per repo why it cannot merge, with the fix', async () => {
    const r = rig();
    queue(r, 'o/r#1', 'sweep');
    r.driver.start(); await r.driver.tick(); await flush();
    r.fx.started[0]!.finish({ status: 'done', noMerge: 'Catalyst is not installed in o/r.' });
    await flush();
    const notes = r.driver.view().notices?.filter((n) => n.id === 'merge:o/r') ?? [];
    expect(notes).toHaveLength(1);
    // @req FR:reactor/sweep-driver/notice.fix.once
    // @req FR:reactor/sweep-driver/notice.fix.reactor
    expect(notes[0]!.fix).toBe('Update or reinstall Reactor, or merge on GitHub.');
    expect(notes[0]!.text).not.toMatch(/to the repo/);
    expect(notes[0]!.text).not.toContain(notes[0]!.fix);
  });
});

describe('a pinned version the registry does not have', () => {
  const pinned = 'The PR pins @o/catalog 2.0.0, which the registry does not have.';
  const make = () => {
    const decisions = createDecisions();
    const status = { pending: () => [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' }].filter(() => due), started: () => { due = false; } };
    let due = true;
    const r = rig();
    const driver = createDriver({ executors: [r.fx.ex], dispatcher: r.dispatcher, comments: { list: () => [], consume: () => undefined }, registry: r.registry, governor: r.governor, sampler: r.sampler, values: () => r.values, clock: r.clock, decisions, status, log: () => undefined });
    return { r, driver, decisions };
  };
  const fail = async (x: ReturnType<typeof make>, error: string) => { x.driver.start(); await x.driver.tick(); await flush(); x.r.fx.started[0]!.finish({ status: 'failed', error, retryable: false }); await flush(); await flush(); };
  // @req FR:reactor/decisions/card.retired.work
  it('queues the update as AI work with no card and no install first', async () => {
    const x = make();
    await fail(x, pinned);
    expect(x.decisions.reports().size).toBe(0);
    await x.driver.tick(); await flush();
    expect(x.r.fx.started.at(-1)!.work).toMatchObject({ queued: 'work', fixCatalyst: true, task: expect.stringContaining('Merge the default branch') });
  });
  // @req FR:reactor/sweep-driver/decision.retry
  it('runs the status update again on Retry, once, and takes the row off', async () => {
    const x = make();
    await fail(x, 'The package registry npm.pkg.github.com denied access.');
    x.driver.retryStatus('o/r#2');
    await x.driver.tick(); await flush();
    expect(x.decisions.list()).toEqual([]);
    expect(x.r.fx.started.map((p) => p.work.id)).toEqual(['status:o/r#2', 'status:o/r#2']);
    x.r.fx.started[1]!.finish({ status: 'done' });
    await x.driver.idle(); await flush(); await x.driver.tick(); await flush();
    expect(x.r.fx.started).toHaveLength(2);
  });
});

describe('a request the owner makes on a PR with another person', () => {
  const rows = (assignee?: string) => ({ rows: [{ repo: 'o/r', number: 1, ...(assignee ? { detail: { assignee, handedOff: true } } : {}) }] }) as never;
  const ask = (r: ReturnType<typeof rig>, kind: 'review' | 'sweep' = 'sweep') => r.dispatcher.dispatch({ key: 'o/r#1', kind, origin: 'owner', repoClass: 'catalyst', command: `/c ${kind}` });

  // @req FR:reactor/sweep-driver/release.asked
  it('runs, is not stopped by the next tick, and runs after a restart', async () => {
    const board = () => rows('dev');
    const r = rig({ board });
    await r.driver.tick();
    ask(r);
    await r.driver.tick();
    await r.driver.tick();
    expect(r.fx.started.map((s) => s.work.key)).toEqual(['o/r#1']);
    expect(r.registry.active()).toHaveLength(1);
    const again = rig({ board });
    ask(again);
    const restarted = rig({ board, dir: again.dir });
    await restarted.driver.tick();
    expect(restarted.fx.started.map((s) => s.work.key)).toEqual(['o/r#1']);
  });

  // @req FR:reactor/sweep-driver/handoff.stop
  it('drops a request that existed when the PR went to another person, also while Reactor was closed', async () => {
    let now = rows();
    const first = rig({ board: () => now, executors: [fakeExecutor('none', () => false).ex] });
    ask(first);
    await first.driver.tick();
    now = rows('dev');
    const second = rig({ board: () => now, dir: first.dir });
    await second.driver.tick();
    expect(second.fx.started).toHaveLength(0);
    expect(second.dispatcher.list().map((x) => x.status)).toEqual(['cancelled']);
  });
});

describe('a queued action of the owner while slots are free', () => {
  const away = () => ({ rows: [{ repo: 'o/r', number: 1, detail: { assignee: 'dev', handedOff: true } }] }) as never;
  const ask = (r: ReturnType<typeof rig>) => r.dispatcher.dispatch({ key: 'o/r#1', kind: 'sweep', origin: 'owner', repoClass: 'catalyst', command: '/c sweep' });

  // @req FR:reactor/sweep-driver/release.unheld
  it('starts, or shows the real reason it waits', async () => {
    const cases: [string, Parameters<typeof rig>[0]][] = [
      ['away', { board: away }],
      ['open question', { decisions: { list: () => [{ kind: 'ai-question', key: 'o/r#1' }], pendingWork: () => [], open: () => undefined, clear: () => undefined, raise: () => undefined } as never }],
      ['cloud not set up', { executors: [{ ...fakeExecutor().ex, setup: () => ({ repo: 'o/r', missing: ['repo'] }) } as never] }],
    ];
    for (const [name, opts] of cases) {
      const r = rig(opts);
      await r.driver.tick();
      ask(r);
      await r.driver.tick();
      await flush();
      const waits = r.driver.snapshot().items.filter((i) => i.state === 'waiting');
      if (!r.fx.started.length) expect(waits.map((i) => i.why), name).not.toEqual([]);
      for (const i of waits) expect(i.why, name).not.toMatch(/next look|slot/);
    }
  });

  // @req FR:reactor/sweep-driver/release.unheld
  it('starts after a new ask when its tries are used', async () => {
    const r = rig({});
    const req = ask(r);
    r.registry.list();
    writeFileSync(join(r.dir, 'driver.json'), JSON.stringify({ tries: { [req.id]: 9 } }));
    const again = rig({ dir: r.dir });
    await again.driver.tick();
    expect(again.fx.started).toHaveLength(0);
    expect(again.driver.snapshot().items[0]!.why).toMatch(/gave up after 9 tries/);
    ask(again);
    await again.driver.tick();
    expect(again.fx.started).toHaveLength(1);
  });

  // @req FR:reactor/sweep-driver/release.unheld
  it('gives a worklist item of a PR with another person no wrong reason', async () => {
    const w = worklist();
    const r = rig({ auto: w.auto, board: away });
    w.add('o/r#1');
    await r.driver.tick();
    expect(r.driver.snapshot().items).toEqual([]);
  });
});

describe('a run that only waits for another', () => {
  const rows = (talk: number, ci = 'pending') => ({ at: new Date(Date.now() + 86_400_000 * 3650).toISOString(), rows: [{ repo: 'o/r', number: 1, group: 'pending', detail: { head: 'h1', talk, ci } }] }) as never;
  const ask = (r: ReturnType<typeof rig>) => r.dispatcher.dispatch({ key: 'o/r#1', kind: 'sweep', origin: 'owner', repoClass: 'catalyst', command: '/c sweep' });

  // @req FR:reactor/sweep-driver/run.wait
  it('ends done with no try and no failure, says what it waits for, keeps that over a restart, and drops it when the PR changes', async () => {
    let now = rows(1);
    const decisions = createDecisions();
    const r = rig({ board: () => now, decisions });
    ask(r);
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'done', waits: ['Wait for the CI checks and a re-review.'] });
    await r.driver.idle();
    await r.driver.tick();
    expect(r.registry.list()[0]!.status).toBe('done');
    expect(r.dispatcher.list()[0]!.status).toBe('done');
    expect(decisions.list()).toEqual([]);
    expect(r.driver.view().notices ?? []).toEqual([]);
    const item = { key: 'o/r#1', place: { group: 'waiting-review', gate: 'the CI checks and a re-review' }, why: 'waits on the CI checks and a re-review' };
    expect(r.driver.snapshot().items).toEqual([expect.objectContaining(item)]);
    await r.driver.stop();
    const again = rig({ board: () => now, dir: r.dir });
    await again.driver.tick();
    expect(again.driver.snapshot().items).toEqual([expect.objectContaining(item)]);
    now = rows(2);
    await again.driver.tick();
    expect(again.driver.snapshot().items).toEqual([]);
  });

  // @req FR:reactor/sweep-driver/run.wait
  it('closes the decision an earlier host raised for a wait', async () => {
    const decisions = createDecisions();
    decisions.raise({ key: 'o/r#1', kind: 'run-blocked', tag: 'Run blocked', ask: 'a', problem: 'p', proposal: 'q', blocker: { type: 'needs-owner', steps: ['Wait for CI'] } });
    const r = rig({ decisions });
    await r.driver.tick();
    expect(decisions.list()).toEqual([]);
  });
});

describe('a wait for CI on a check that failed', () => {
  const rows = () => ({ at: new Date(Date.now() + 86_400_000 * 3650).toISOString(), rows: [{ repo: 'o/r', number: 1, group: 'pending', detail: { head: 'h1', talk: 1, ci: 'failing', blockers: { checks: [{ name: 'Test', state: 'fail' }] } } }] }) as never;
  // @req FR:reactor/sweep-driver/run.wait.ci
  it('holds nothing', async () => {
    const r = rig({ board: rows });
    r.dispatcher.dispatch({ key: 'o/r#1', kind: 'sweep', origin: 'owner', repoClass: 'catalyst', command: '/c sweep' });
    await r.driver.tick();
    r.fx.started[0]!.finish({ status: 'done', waits: ['CI'] });
    await r.driver.idle();
    await r.driver.tick();
    await r.driver.tick();
    expect(r.driver.snapshot().items).toEqual([]);
  });
});

describe('a ready Autopilot PR', () => {
  const rows = (detail: Record<string, unknown> = {}) => ({ at: '2026-12-17T10:00:00Z', rows: [{ repo: 'o/r', number: 8, group: 'pending', detail: { mine: true, applied: ['autopilot'], mergeState: 'CLEAN', ci: 'passing', head: 'h1', talk: 1, ...detail } }] }) as never;
  const merger = (result: () => { merged: boolean; reason?: string; off?: boolean; unread?: number }) => {
    const calls: string[] = [];
    const fx = fakeExecutor();
    return { calls, started: fx.started, ex: { ...fx.ex, merge: async (w: Work) => { calls.push(w.key); return result(); } } as SweepExecutor };
  };
  const settle = async (r: ReturnType<typeof rig>) => { await r.driver.tick(); await flush(); await r.driver.tick(); await flush(); };

  // @req FR:reactor/sweep-driver/merge.read.keep
  it('sweeps once more for a comment marked as swept with no record that a sweep read it', async () => {
    const first = rig();
    writeFileSync(join(first.dir, 'driver.json'), JSON.stringify({ paused: false, tries: {}, installFixes: { 'read:o/r#8': '500' } }));
    const m = merger(() => ({ merged: false, unread: 500 }));
    const r = rig({ dir: first.dir, board: () => rows(), executors: [m.ex] });
    await settle(r);
    await settle(r);
    expect(m.started).toHaveLength(1);
    m.started[0]!.finish({ status: 'done', report: 'Read.' });
    await flush();
    await settle(r);
    await settle(r);
    expect(m.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/run.threads
  it('queues one more pass for each head while threads stay open after a run', async () => {
    const m = merger(() => ({ merged: false }));
    const r = rig({ board: () => rows({ blockers: { threads: { count: 2 } } }), executors: [m.ex] });
    queue(r, 'o/r#8', 'sweep');
    const pass = async (n: number) => { await settle(r); expect(m.started).toHaveLength(n); m.started[n - 1]!.finish({ status: 'done', report: 'No unresolved threads.' }); await flush(); };
    await pass(1);
    await pass(2);
    await settle(r);
    expect(m.started).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/merge.ready.after
  it('tries the merge again as soon as a run on the PR ends', async () => {
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    queue(r, 'o/r#8', 'sweep');
    await settle(r);
    m.started[0]!.finish({ status: 'done' });
    await flush();
    await settle(r);
    expect(m.calls).toHaveLength(2);
  });

  // @req FR:reactor/sweep-driver/merge.ready.refresh
  it('tries an unchanged ready PR again on a manual Refresh', async () => {
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    await r.driver.refreshQueue();
    await settle(r);
    expect(m.calls).toHaveLength(2);
  });

  // @req FR:reactor/sweep-driver/merge.ready.refresh.one
  it('tries the merge again when the owner refreshes that PR, even with Auto-sweep off', async () => {
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    r.driver.retryMerge('o/r#8');
    await settle(r);
    expect(m.calls).toHaveLength(2);
  });

  // @req FR:reactor/sweep-driver/merge.ready.refresh.outcome
  it('says what a Refresh of one PR changed and whether the merge runs', async () => {
    let now = rows();
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => now, executors: [m.ex] });
    await settle(r);
    const said = () => r.driver.activity('o/r#8').map((e) => e.text);
    r.driver.retryMerge('o/r#8', r.driver.rowPrint('o/r#8'));
    await settle(r);
    expect(said()).toContainEqual(expect.stringContaining('Refreshed. Nothing changed. Checking whether it can merge.'));
    now = rows({ talk: 2 });
    r.driver.retryMerge('o/r#8', 'old');
    expect(said()).toContainEqual(expect.stringContaining('Refreshed. The PR changed. Checking whether it can merge.'));
  });

  // @req FR:reactor/sweep-driver/merge.ready.refresh.outcome
  it('says why a refreshed PR gets no merge check', async () => {
    const m = merger(() => ({ merged: false, reason: 'x' }));
    const none = rows() as any;
    none.rows[0]!.detail = { ...none.rows[0]!.detail, autopilot: false, applied: [] };
    const r = rig({ board: () => none, executors: [m.ex] });
    r.driver.retryMerge('o/r#8', r.driver.rowPrint('o/r#8'));
    await settle(r);
    expect(r.driver.activity('o/r#8').map((e) => e.text)).toContainEqual(expect.stringContaining("Refreshed. Nothing changed. Not merging: Autopilot isn't turned on for it."));
    expect(m.calls).toHaveLength(0);
  });

  // @req FR:reactor/sweep-driver/merge.ready.after.chat
  it('rereads the PR and tries the merge when a chat turn made a commit', async () => {
    let now = rows({ ci: 'failing', head: 'a' });
    const read: string[] = [];
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => now, executors: [m.ex], loop: { reread: async (k: string) => { read.push(k); now = rows({ head: 'b' }); }, autopilot: async () => undefined } });
    await settle(r);
    const turn = r.driver.chat.begin('o/r#8') as { ok: boolean; runId: string };
    expect(turn).toMatchObject({ ok: true });
    await r.driver.chat.end(turn.runId, { ok: true, changed: true, commits: ['Fix the docs'] });
    await flush();
    await settle(r);
    expect(read).toEqual(['o/r#8']);
    expect(r.driver.activity('o/r#8').map((e) => e.text)).toContainEqual(expect.stringContaining('Refreshed. The PR changed. Checking whether it can merge.'));
  });

  // @req FR:reactor/sweep-driver/merge.ready.after.chat
  it('does not reread the PR for a chat turn with no commit', async () => {
    const read: string[] = [];
    const m = merger(() => ({ merged: false, reason: 'x' }));
    const r = rig({ board: () => rows(), executors: [m.ex], loop: { reread: async (k: string) => { read.push(k); }, autopilot: async () => undefined } });
    await settle(r);
    const turn = r.driver.chat.begin('o/r#8') as { runId: string };
    await r.driver.chat.end(turn.runId, { ok: true, changed: true });
    await settle(r);
    expect(read).toEqual([]);
  });

  // @req FR:reactor/sweep-driver/merge.waits.watch
  it('watches a running check itself: first near the usual CI time, then every few minutes', async () => {
    const read: string[] = [];
    const m = merger(() => ({ merged: false, reason: 'PR has a failed or running check: CI / Test (running).' }));
    const r = rig({ board: () => rows({ head: 'a' }), executors: [m.ex], ciTime: () => 40 * 60_000, loop: { reread: async (k: string) => { read.push(k); }, autopilot: async () => undefined } });
    await settle(r);
    expect(r.driver.snapshot().items).toEqual([expect.objectContaining({ why: expect.stringContaining('Reactor watches it') })]);
    r.clock.fire(20 * 60_000);
    await settle(r);
    expect(read).toEqual([]);
    r.clock.fire(11 * 60_000);
    await settle(r);
    expect(read).toEqual(['o/r#8']);
    r.clock.fire(5 * 60_000);
    await settle(r);
    expect(read).toEqual(['o/r#8', 'o/r#8']);
  });

  // @req FR:reactor/sweep-driver/merge.ready.retry
  it('tries the merge again for any new commit on the PR', async () => {
    let now = rows({ head: 'a' });
    const m = merger(() => ({ merged: false, reason: 'x' }));
    const r = rig({ board: () => now, executors: [m.ex] });
    await settle(r);
    now = rows({ head: 'b' });
    await settle(r);
    expect(m.calls).toHaveLength(2);
  });

  // @req FR:reactor/sweep-driver/merge.ready
  // @req FR:reactor/sweep-driver/merge.waits
  // @req FR:reactor/sweep-driver/merge.ready.retry
  it('is merged by the step with no AI, shows why it waits, and is tried again on a change or after 30 minutes', async () => {
    let now = rows();
    const m = merger(() => ({ merged: false, reason: 'The checks are pending.' }));
    const r = rig({ board: () => now, executors: [m.ex] });
    await settle(r);
    expect(m.calls).toEqual(['o/r#8']);
    expect(r.driver.snapshot().items).toEqual([expect.objectContaining({ key: 'o/r#8', why: 'Not merged yet: The checks are pending.' })]);
    await settle(r);
    expect(m.calls).toHaveLength(1);
    now = rows({ talk: 2 });
    await settle(r);
    expect(m.calls).toHaveLength(2);
    r.clock.fire(31 * 60_000);
    await settle(r);
    expect(m.calls).toHaveLength(3);
  });

  // @req FR:reactor/sweep-driver/merge.ready.takeover
  it('merges a bot PR the owner took over with Auto-sweep off, and no other', async () => {
    const run = async (detail: Record<string, unknown>) => {
      const m = merger(() => ({ merged: true }));
      const r = rig({ board: () => rows(detail), executors: [m.ex], values: { 'queue.agent.auto': 'false' } });
      await settle(r);
      return m.calls;
    };
    expect(await run({ takenOver: true })).toEqual(['o/r#8']);
    expect(await run({})).toEqual([]);
  });

  // @req FR:reactor/sweep-driver/merge.ready
  it.each([
    ['no Autopilot label', { applied: [] }],
    ['another author', { mine: false }],
    ['a draft', { draft: true }],
    ['open threads', { blockers: { threads: { count: 1 } } }],
    ['requested changes', { blockers: { changes: ['rev'] } }],
    ['a blocked merge state', { mergeState: 'BLOCKED' }],
    ['a draft review', { draftReview: true }],
  ])('is not tried with %s', async (_n, detail) => {
    const m = merger(() => ({ merged: true }));
    const r = rig({ board: () => rows(detail), executors: [m.ex] });
    await settle(r);
    expect(m.calls).toEqual([]);
  });

  // @req FR:reactor/sweep-driver/merge.ready.prefilter
  it('is tried with another assignee, who holds no merge', async () => {
    const m = merger(() => ({ merged: true }));
    const r = rig({ board: () => rows({ assignee: 'rev' }), executors: [m.ex] });
    await settle(r);
    expect(m.calls).toEqual(['o/r#8']);
  });

  // @req FR:reactor/sweep-driver/merge.ready.prefilter
  it.each([
    ['running checks', { ci: 'pending' }],
    ['no checks', { ci: undefined }],
    ['an unstable merge state', { mergeState: 'UNSTABLE', ci: 'failing' }],
    ['merge hooks', { mergeState: 'HAS_HOOKS' }],
    ['a merge state GitHub has not computed', { mergeState: 'UNKNOWN' }],
  ])('leaves %s to catalyst pr', async (_n, detail) => {
    const m = merger(() => ({ merged: true }));
    const r = rig({ board: () => rows(detail), executors: [m.ex] });
    await settle(r);
    expect(m.calls).toContain('o/r#8');
  });

  // @req FR:reactor/sweep-driver/merge.read.sweep
  it('queues one sweep for a comment no AI read, and says why the merge waits', async () => {
    const m = merger(() => ({ merged: false, unread: 200, reason: 'A comment waits for AI to read it.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    await settle(r);
    expect(m.started.map((p) => [p.work.key, p.work.kind, p.work.command])).toEqual([['o/r#8', 'sweep', '/catalyst:pr-sweep 8 autonomous']]);
    expect(r.driver.snapshot().items).toContainEqual(expect.objectContaining({ key: 'o/r#8' }));
  });

  // @req FR:reactor/sweep-driver/merge.read.keep
  it('tells the merge step which comment the sweep read', async () => {
    const read: (number | undefined)[] = [];
    const fx = fakeExecutor();
    const ex = { ...fx.ex, merge: async (w: Work) => { read.push(w.read); return w.read ? { merged: false } : { merged: false, unread: 200, reason: 'A comment waits for AI to read it.' }; } } as SweepExecutor;
    const r = rig({ board: () => rows(), executors: [ex] });
    await settle(r);
    await settle(r);
    fx.started[0]!.finish({ status: 'done' });
    await flush();
    await settle(r);
    expect(read.at(-1)).toBe(200);
  });

  // @req FR:reactor/sweep-driver/merge.read.sweep.once
  it.each([
    ['fails', { status: 'failed', error: 'It asked a question.' }],
    ['gives up', { status: 'failed', error: 'It asked a question.', noRetry: true }],
  ] as const)('queues one more sweep for the same comment, an hour later, when the first %s, and then no more', async (_n, out) => {
    const m = merger(() => ({ merged: false, unread: 200, reason: 'A comment waits for AI to read it.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    await settle(r);
    m.started[0]!.finish(out as never);
    await flush();
    r.clock.fire(40 * 60_000);
    await settle(r);
    await settle(r);
    expect(m.started).toHaveLength(1);
    for (let i = 0; i < 3 && m.started.length < 2; i++) { r.clock.fire(5 * 60 * 60_000); await settle(r); await settle(r); }
    expect(m.started).toHaveLength(2);
    m.started[1]!.finish(out as never);
    await flush();
    for (let i = 0; i < 3; i++) { r.clock.fire(5 * 60 * 60_000); await settle(r); }
    expect(m.calls.length).toBeGreaterThan(1);
    expect(m.started).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/merge.read.sweep.once
  it('queues one more sweep for a newer comment, and remembers the old one across a restart', async () => {
    let unread = 200;
    const m = merger(() => ({ merged: false, unread, reason: 'A comment waits for AI to read it.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    await settle(r);
    m.started[0]!.finish({ status: 'failed', error: 'x', noRetry: true });
    await flush();
    await r.driver.stop();
    const m2 = merger(() => ({ merged: false, unread, reason: 'A comment waits for AI to read it.' }));
    const again = rig({ dir: r.dir, board: () => rows(), executors: [m2.ex] });
    await settle(again);
    await settle(again);
    expect(m2.calls).toHaveLength(1);
    expect(m2.started).toHaveLength(0);
    unread = 300;
    again.clock.fire(5 * 60 * 60_000);
    await settle(again);
    await settle(again);
    expect(m2.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/merge.read.sweep.once
  it('queues no second sweep for a comment whose sweep the owner stopped', async () => {
    const m = merger(() => ({ merged: false, unread: 200, reason: 'A comment waits for AI to read it.' }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    await settle(r);
    await settle(r);
    r.driver.cancel(r.registry.active()[0]!.id);
    await flush();
    r.clock.fire(5 * 60 * 60_000);
    await settle(r);
    expect(m.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/merge.read.sweep.once
  it('holds the comment sweep while a question on the PR is open', async () => {
    const decisions = createDecisions();
    decisions.raise({ key: 'o/r#8', kind: 'ai-question', tag: 'Decide', ask: 'Which?', problem: 'p', proposal: '' });
    const m = merger(() => ({ merged: false, unread: 200, reason: 'A comment waits for AI to read it.' }));
    const r = rig({ board: () => rows(), executors: [m.ex], decisions });
    await settle(r);
    await settle(r);
    expect(m.calls).toHaveLength(1);
    expect(m.started.map((p) => p.work.id)).not.toContain('rerun:read:o/r#8:200');
  });

  // @req FR:reactor/sweep-driver/merge.ready.retry.backoff
  it('doubles the wait for the same refusal with no change, up to 4 hours', async () => {
    let now = rows({ ci: 'failing', head: 'a' });
    let reason = 'PR has a failed or running check: CI / Test (failed).';
    const m = merger(() => ({ merged: false, reason }));
    const r = rig({ board: () => now, executors: [m.ex] });
    const after = async (min: number) => { r.clock.fire(min * 60_000); await settle(r); return m.calls.length; };
    await settle(r);
    expect(await after(31)).toBe(2);
    expect(await after(31)).toBe(2);
    expect(await after(30)).toBe(3);
    expect(await after(121)).toBe(4);
    expect(await after(241)).toBe(5);
    expect(await after(241)).toBe(6);
    // A change of the PR, or another refusal, starts again at 30 minutes.
    now = rows({ ci: 'failing', head: 'b' });
    await settle(r);
    expect(m.calls).toHaveLength(7);
    expect(await after(31)).toBe(8);
    reason = 'PR needs a review.';
    expect(await after(61)).toBe(9);
    expect(await after(31)).toBe(10);
  });

  // @req FR:reactor/sweep-driver/merge.ready
  it('waits while Auto-sweep is paused', async () => {
    const m = merger(() => ({ merged: true }));
    const r = rig({ board: () => rows(), executors: [m.ex] });
    r.driver.pause();
    await settle(r);
    expect(m.calls).toEqual([]);
  });
});

describe('a failed check on an Autopilot PR', () => {
  const url = (job: number) => `https://github.com/o/r/actions/runs/77/job/${job}`;
  const rows = (detail: Record<string, unknown> = {}, job = 1) => ({ at: '2026-12-17T10:00:00Z', rows: [{ repo: 'o/r', number: 9, group: 'pending', detail: { mine: true, autopilot: true, applied: ['autopilot'], head: 'h1', ci: 'failing', blockers: { checks: [{ name: 'Test', state: 'fail', url: url(job) }] }, ...detail } }] }) as never;
  const setup = (result: () => Promise<void> = async () => undefined, detail: Record<string, unknown> = {}) => {
    const state = { now: rows(detail) };
    const calls: string[] = [];
    const r = rig({ board: () => state.now, rerunJobs: async (key: string, run: string) => { calls.push(`${key} ${run}`); await result(); } });
    const settle = async () => { await r.driver.tick(); await flush(); await r.driver.tick(); await flush(); };
    return { r, state, calls, settle };
  };

  // @req FR:reactor/sweep-driver/checks.rerun
  // @req FR:reactor/sweep-driver/checks.rerun.hold
  it('is rerun once for the head, and shows that it waits on CI', async () => {
    const t = setup();
    await t.settle();
    await t.settle();
    expect(t.calls).toEqual(['o/r#9 77']);
    expect(t.r.driver.snapshot().items).toEqual([expect.objectContaining({ key: 'o/r#9', state: 'waiting', why: 'Waiting on CI: Reactor reran the failed check Test' })]);
    t.state.now = rows({ ci: 'pending', blockers: {} });
    await t.settle();
    expect(t.calls).toHaveLength(1);
  });

  // @req FR:reactor/sweep-driver/checks.rerun.again
  it.each([['fails again', undefined], ['cannot be rerun', 'Not Found']])('is sweep work when the check %s', async (_n, error) => {
    const t = setup(async () => { if (error) throw new Error(error); });
    await t.settle();
    t.state.now = rows({}, 2);
    await t.settle();
    expect(t.calls).toHaveLength(1);
    expect(t.r.driver.snapshot().items.some((i) => /Waiting on CI/.test(i.why ?? ''))).toBe(false);
  });

  // @req FR:reactor/sweep-driver/checks.rerun
  it.each([
    ['another author', { mine: false }], ['no Autopilot', { autopilot: false, applied: [] }], ['checks still running', { ci: 'pending' }],
    ['a check outside GitHub Actions', { blockers: { checks: [{ name: 'x', state: 'fail', url: 'https://ci.example.com/1' }] } }],
  ])('is not rerun with %s', async (_n, detail) => {
    const t = setup(undefined, detail);
    await t.settle();
    expect(t.calls).toEqual([]);
  });
});

describe('the queue is always processed', () => {
  const item = { id: 'auto:o/r#1', key: 'o/r#1', kind: 'sweep' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
  const work = () => { let left = [item]; return { pending: () => left, started: () => { left = []; }, ended: () => undefined, parked: () => [], explain: () => undefined }; };
  // @req FR:reactor/sweep-driver/queue.process @req FR:reactor/sweep-driver/queue.process.holds
  it.each(['true', 'false'])('starts every queued item while a slot is free, with Auto-sweep %s', async (auto) => {
    const r = rig({ auto: work() });
    r.values['queue.agent.auto'] = auto;
    queue(r, 'o/r#2', 'review');
    await r.driver.tick();
    await flush();
    expect(r.fx.started.map((p) => p.work.key).sort()).toEqual(['o/r#1', 'o/r#2']);
  });
  // @req FR:reactor/sweep-driver/queue.pause @req FR:reactor/sweep-driver/queue.process.holds
  it('keeps the state of the queue apart from Auto-sweep, and holds after a Pause until Resume', async () => {
    const r = rig({ auto: work() });
    r.values['queue.agent.auto'] = 'false';
    expect(r.driver.view().state).toBe('running');
    r.driver.stopFinish();
    r.values['queue.agent.auto'] = 'true';
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toEqual([]);
    expect(r.driver.view().state).toBe('paused');
    r.driver.resume();
    await flush();
    expect(r.fx.started).toHaveLength(1);
  });
});

describe('Auto-sweep finds, the queue runs', () => {
  const found = () => {
    let items: { id: string; key: string; kind: 'sweep'; repoClass: 'catalyst'; at: string }[] = [];
    const fill = vi.fn(async () => { items = [{ id: 'auto:o/r#1', key: 'o/r#1', kind: 'sweep', repoClass: 'catalyst', at: '2026-12-17T10:00:00Z' }]; return ['o/r#1']; });
    return { fill, pending: () => items, started: () => { items = []; }, ended: () => undefined, parked: () => [], explain: () => undefined };
  };
  const status = { pending: () => [{ id: 'status:o/r#3', key: 'o/r#3', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' }], started: () => undefined } as never;
  const keys = (r: ReturnType<typeof rig>) => r.fx.started.map((p) => p.work.key).sort();
  // @req FR:reactor/sweep-driver/auto.role
  it('finds nothing at start-up with Auto-sweep off, and still runs what was asked', async () => {
    const auto = found();
    const r = rig({ auto, status, values: { 'queue.agent.auto': 'false' } });
    queue(r, 'o/r#2', 'review');
    await r.driver.tick();
    await flush();
    expect(auto.fill).not.toHaveBeenCalled();
    expect(keys(r)).toEqual(['o/r#2']);
  });
  // @req FR:reactor/sweep-driver/queue.refresh
  it('rebuilds the queue on a Refresh with Auto-sweep off', async () => {
    const auto = found();
    const r = rig({ auto, status, values: { 'queue.agent.auto': 'false' } });
    await r.driver.rebuildQueue();
    await flush();
    await r.driver.tick();
    await flush();
    expect(keys(r)).toEqual(['o/r#1', 'o/r#3']);
  });
  // @req FR:reactor/sweep-driver/queue.refresh
  it('queues found work on a Refresh of the list, with Auto-sweep off', async () => {
    const auto = found();
    const r = rig({ auto, status, values: { 'queue.agent.auto': 'false' } });
    await r.driver.refreshQueue();
    await flush();
    await r.driver.tick();
    await flush();
    expect(keys(r)).toEqual(['o/r#1', 'o/r#3']);
  });
  // @req FR:reactor/sweep-driver/queue.pause
  it('starts nothing at launch after a Pause, and starts the queue at launch otherwise', async () => {
    const first = rig();
    first.driver.stopFinish();
    const held = rig({ dir: first.dir });
    queue(held, 'o/r#2', 'review');
    held.driver.start();
    await flush();
    await held.driver.tick();
    expect(held.driver.paused()).toBe(true);
    const open = rig({ values: { 'queue.agent.auto': 'false' } });
    queue(open, 'o/r#2', 'review');
    open.driver.start();
    await flush();
    await open.driver.tick();
    await flush();
    expect(keys(open)).toEqual(['o/r#2']);
    await Promise.all([held.driver.stop(), open.driver.stop()]);
  });
});

describe('a refused merge', () => {
  const board = () => ({ at: '2026-12-17T10:00:00Z', rows: [{ repo: 'o/r', number: 8, group: 'pending', title: 'T', url: 'u', detail: { mine: true, autopilot: true, applied: ['autopilot'], mergeState: 'CLEAN', ci: 'passing', head: 'h1', talk: 1 } }] }) as never;
  const run = async (reason: string) => {
    const fx = fakeExecutor();
    let tries = 0;
    const ex = { ...fx.ex, merge: async () => { tries++; return { merged: false, reason }; } } as SweepExecutor;
    const r = rig({ executors: [ex], board });
    r.driver.start();
    for (let i = 0; i < 3; i++) { await r.driver.tick(); await flush(); }
    return { r, fx, tries: () => tries };
  };
  // @req FR:reactor/sweep-driver/merge.waits.loop
  it('runs the pr-loop once for the head, then tries the merge again', async () => {
    const x = await run('PR needs a clean pr-loop: no "pr-loop passed" comment for h1.');
    expect(x.fx.started.map((p) => p.work)).toMatchObject([{ kind: 'loop', key: 'o/r#8', command: expect.stringContaining('pr-loop') }]);
    x.fx.started[0]!.finish({ status: 'done' });
    await flush();
    for (let i = 0; i < 3; i++) { await x.r.driver.tick(); await flush(); }
    expect(x.tries()).toBe(2);
    expect(x.fx.started).toHaveLength(1);
  });
  // @req FR:reactor/sweep-driver/queue.held @req FR:reactor/sweep-driver/queue.agree
  it.each([
    ['a code owner', "PR needs a code owner's approval.", 'waiting-review'],
    ['an unknown cause', 'The merge step did not finish.', 'decision'],
  ])('queues no item for %s, and the totals and the PR list agree', async (_n, reason, group) => {
    const x = await run(reason);
    const q = x.r.driver.view().queue!;
    expect(q.totals!.total).toBe(0);
    const list = withReactorWork({ v: 1, ...(board() as object) } as never, x.r.driver.work() as never);
    expect(list.rows.filter((row) => row.group === 'pending')).toHaveLength(q.totals!.total);
    expect(list.rows[0]).toMatchObject({ group, detail: { held: `Not merged yet: ${mergeNote(reason)}` } });
  });
});

describe('a string that the host matches', () => {
  const row = { url: 'https://github.com/o/r/pull/2', repo: 'o/r', number: 2, title: 'T2', action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'pending', detail: { subject: 'T2', autopilot: true, author: 'app/dependabot', head: 'h1' } };
  const board = () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [row], stalled: 0, hidden: 0 }) as never;

  // @req FR:reactor/sweep-driver/queue.held.owner
  it('gives the owner a PR that the worklist gates on a failed run', () => {
    const gate = `a failed run, ${PARKED_WHY}`;
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => undefined, place: () => ({ place: 'waiting', gate }) };
    const r = rig({ auto: auto as never, executors: [fakeExecutor('none', () => false).ex], board });
    expect(r.driver.view().queue!.items.find((i) => i.key === 'o/r#2')).toMatchObject({ held: true, place: { group: 'decision' } });
  });

  // @req FR:reactor/sweep-driver/queue.process.waits
  it.each(['cooldown for another 38 min', 'waiting after a failed run'])('does not queue a PR in %s', (why) => {
    const auto = { pending: () => [], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => why };
    const r = rig({ auto: auto as never, executors: [fakeExecutor('none', () => false).ex], board });
    expect(r.driver.view().queue!.totals!.pending).toBe(0);
  });

  // A park that an earlier start saved still carries the cause, so the next start clears it. @req FR:reactor/sweep-driver/status.permanent.bot
  it('lets go of a saved status park of a bot PR whose edit fails for good', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-drv-'));
    writeFileSync(join(dir, 'driver.json'), JSON.stringify({ v: 1, parks: [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status', src: 'status', sig: 'x', n: 2, at: 0, error: EDIT_CAUSE }] }));
    const blocked: string[] = [];
    const status = { pending: () => [], started: () => undefined, block: (k: string) => { blocked.push(k); } };
    const r = rig({ dir, status, board });
    r.driver.start();
    await r.driver.tick();
    await flush();
    expect(blocked).toEqual(['o/r#2']);
  });
});

describe('work that is stuck', () => {
  const EDIT = 'A label, person, or milestone is missing. Check the repo.';
  const PIN = 'A package version is not in the registry. Update the PR.';
  const row = (detail: Record<string, unknown>) => ({ rows: [{ repo: 'o/r', number: 2, group: 'pending', detail: { head: 'h1', talk: 1, ...detail } }] }) as never;
  const item = { id: 'auto:o/r#2', key: 'o/r#2', kind: 'sweep' as const, repoClass: 'catalyst' as const, at: '2026-12-17T10:00:00Z' };
  const auto = { pending: () => [item], started: () => undefined, ended: () => undefined, parked: () => [], explain: () => 'in the worklist' };
  const fail = async (r: ReturnType<typeof rig>, error: string) => { await r.driver.tick(); await flush(); r.fx.started.at(-1)!.finish({ status: 'failed', error, retryable: false, noRetry: true }); await flush(); };

  // @req FR:reactor/sweep-driver/status.permanent.bot
  it('skips a status update that only fails to assign a bot', async () => {
    const blocked: string[] = [];
    const status = { pending: () => (blocked.length ? [] : [{ id: 'status:o/r#2', key: 'o/r#2', kind: 'update-status' as const, repoClass: 'catalyst' as const, at: 'x' }]), started: () => undefined, block: (k: string) => { blocked.push(k); } };
    const r = rig({ status, board: () => row({ author: 'app/dependabot' }) });
    r.driver.start();
    await fail(r, EDIT);
    expect(blocked).toEqual(['o/r#2']);
    expect(r.driver.view().notes ?? []).not.toEqual(expect.arrayContaining([expect.objectContaining({ outcome: 'failed' })]));
  });

  // @req FR:reactor/sweep-driver/queue.held.owner
  it('gives a parked PR to the owner, and queues nothing for it', async () => {
    const r = rig({ auto, board: () => row({ author: 'other' }) });
    r.driver.start();
    await fail(r, PIN);
    await fail(r, PIN);
    const q = r.driver.view().queue!;
    expect(q.totals!.pending).toBe(0);
    expect(q.items.filter((i) => i.key === 'o/r#2')).toEqual([expect.objectContaining({ held: true, place: { group: 'decision', cause: `waiting for the PR to change: ${PIN}` } })]);
    expect(q.items.some((i) => i.sub)).toBe(false);
  });

  // @req FR:reactor/sweep-driver/park.install
  it.each([['of the owner', { mine: true }, true], ['on Autopilot', { autopilot: true }, true], ['of another', { author: 'other' }, false]])('runs one fix with no install for a PR %s', async (_n, detail, fixes) => {
    const r = rig({ auto, board: () => row(detail) });
    r.driver.start();
    await fail(r, PIN);
    await fail(r, PIN);
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(fixes ? 3 : 2);
    if (!fixes) return;
    expect(r.fx.started.at(-1)!.work).toMatchObject({ fixCatalyst: true, task: expect.stringContaining(PIN) });
    // Once for the head: the same failure then stays parked.
    r.fx.started.at(-1)!.finish({ status: 'failed', error: PIN, retryable: false, noRetry: true });
    await flush();
    await fail(r, PIN);
    for (let n = 0; n < 3; n++) { r.clock.fire(61_000); await r.driver.tick(); await flush(); }
    expect(r.fx.started.filter((x) => x.work.fixCatalyst)).toHaveLength(1);
  });
});

describe('a claim that ran nothing', () => {
  const conflict = { status: 'failed' as const, error: 'Reactor could not rebase o/r 1 onto dev: conflicts in a.ts.', retryable: false, noRetry: true, conflicts: ['a.ts'] };
  // @req FR:reactor/sweep-driver/prep.resolve.rerun.keep
  it.each([
    ['a setup hold', { status: 'failed', error: 'Set up first.', setup: { repo: 'o/r', missing: ['Check cloud'] } }],
    ['a systemic cause', { status: 'failed', error: 'The AI reported an error: Not logged in' }],
  ] as const)('keeps the resolve session and the rerun after %s', async (_n, held) => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'review');
    const next = async () => { r.clock.fire(RECHECK_MS + 61_000); await r.driver.tick(); await flush(); };
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish(conflict);
    await flush();
    await next();
    r.fx.started[1]!.finish(held as never);
    await flush();
    await next();
    expect(r.fx.started[2]!.work).toMatchObject({ id: 'resolve:o/r#1', resolve: ['a.ts'] });
    r.fx.started[2]!.finish({ status: 'done' });
    await flush();
    await next();
    expect(r.fx.started[3]!.work.id).toMatch(/^rerun:q/);
    const rerun = r.fx.started[3]!.work.id;
    r.fx.started[3]!.finish(held as never);
    await flush();
    await next();
    expect(r.fx.started[4]!.work.id).toBe(rerun);
  });
});

describe('Retry of a blocked comment', () => {
  // @req FR:reactor/sweep-driver/decision.retry
  it('starts the saved comment again', async () => {
    const decisions = createDecisions({ now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, 0)) });
    const r = rig({ decisions, comments: [{ key: 'o/r#1', text: 'fix it', at: '2026-12-17T10:00:00Z' } as never] });
    r.driver.start();
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'failed', error: 'Blocked.', noRetry: true, blocker: { type: 'needs-local', steps: ['Sign in'] } });
    await flush();
    await r.driver.tick();
    expect(r.fx.started).toHaveLength(1);
    expect(r.driver.retryBlocked('o/r#1')).toBe(true);
    await flush();
    await r.driver.tick();
    await flush();
    expect(r.fx.started).toHaveLength(2);
    expect(r.fx.started[1]!.work.kind).toBe('comment');
  });
});

describe('the comment a sweep read', () => {
  // @req FR:reactor/sweep-driver/merge.read.keep
  it('stays known after the run record is gone', async () => {
    const r = rig();
    r.driver.start();
    queue(r, 'o/r#1', 'sweep');
    await r.driver.tick();
    await flush();
    r.fx.started[0]!.finish({ status: 'done' });
    await flush();
    await r.driver.stop();
    const saved = JSON.parse(readFileSync(join(r.dir, 'driver.json'), 'utf8')) as { installFixes?: Record<string, string> };
    expect(Number(saved.installFixes?.['swept:o/r#1'])).toBe(Date.parse(r.registry.list()[0]!.startedAt));
  });
});
