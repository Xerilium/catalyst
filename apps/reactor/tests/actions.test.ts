import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { GitHubWriter, WriteError } from '@xerilium/catalyst-queue/write';
import { ActionError, createActions, isAction, nextMonday, renameRetry } from '../src/host/actions';
import { readBanners } from '../src/host/banners';
import { createDispatcher } from '../src/host/dispatch';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const tmp = () => mkdtempSync(join(tmpdir(), 'reactor-act-'));
const list: QueueList = { v: 1, at: 'x', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; vi.useRealTimers(); });

/** The author of every PR in a test: someone else, and the owner (dev) in an Autopilot test. */
let author = 'other';
beforeEach((ctx) => { author = /utopilot|ready step/.test(ctx.task.name) ? 'dev' : 'other'; });

/** A writer that never reaches GitHub: every call is a spy. */
const stubWriter = (over: Partial<Record<'approve' | 'markReady' | 'ensureLabel' | 'requestChanges' | 'setLabel' | 'repoInfo' | 'authored' | 'assign' | 'me' | 'authoredBy' | 'comment' | 'requestReview' | 'refreshLabel' | 'hasLabel', unknown>> = {}) => {
  const w = {
    approve: vi.fn(async () => undefined),
    requestReview: vi.fn(async () => ['Roland']),
    setLabel: vi.fn(async (_r: string, _n: number, kind: string, op?: string) => ({ label: `L-${kind}`, added: op !== 'remove' })),
    repoInfo: vi.fn(async () => ({ catalyst: true, labels: {} })),
    authored: vi.fn(async () => false),
    authoredBy: vi.fn(async () => ({ login: author, bot: false, fork: false })),
    me: vi.fn(async () => 'dev'),
    hasLabel: vi.fn(async () => false),
    markReady: vi.fn(async () => { throw new WriteError(409, 'o / r 1 is not a draft.'); }),
    ...over,
  };
  return w as typeof w & GitHubWriter;
};

const make = (over: Partial<Parameters<typeof createActions>[0]> = {}) => {
  const dir = tmp();
  const file = join(dir, 'actions.json');
  const writer = stubWriter();
  const refreshed: string[] = [];
  const relists = { n: 0 };
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(2026, 11, 9, 10) });
  return { dir, file, writer, refreshed, relists, dispatcher, a: createActions({ file, now: () => new Date(2026, 11, 9, 10), writer: async () => writer, dispatcher, refresh: async (k) => { refreshed.push(k); }, relist: () => { relists.n++; }, ...over }) };
};

describe('nextMonday', () => {
  // @req FR:reactor/actions/set.kinds
  it('is the coming Monday at local midnight, never today', () => {
    expect(nextMonday(new Date(2026, 11, 9, 10))).toEqual(new Date(2026, 11, 14));
    expect(nextMonday(new Date(2026, 11, 14, 0, 0))).toEqual(new Date(2026, 11, 21));
    expect(nextMonday(new Date(2026, 11, 13, 23))).toEqual(new Date(2026, 11, 14));
  });
});

describe('approve and merge a bot PR', () => {
  const botBy = (over: Parameters<typeof stubWriter>[0] = {}) => {
    const order: string[] = [];
    const writer = stubWriter({
      me: vi.fn(async () => 'dev'),
      authoredBy: vi.fn(async () => ({ login: 'dependabot[bot]', bot: true, fork: false })),
      approve: vi.fn(async () => { order.push('approve'); }),
      setLabel: vi.fn(async (_r: string, _n: number, _k: string, op?: string) => { order.push(`label ${op}`); return { label: 'Autopilot', added: op !== 'remove' }; }),
      ...over,
    });
    const adopt = vi.fn();
    return { order, writer, adopt, m: make({ writer: async () => writer, adopted: { adopt, handOff: vi.fn(), adopted: () => [] } }) };
  };

  // @req FR:reactor/actions/approve.bot.merge
  it('approves, adds Autopilot, and takes the PR over, with no sweep of its own', async () => {
    const { m, order, adopt } = botBy();
    const r = await m.a.act('o/r#5', { kind: 'approve-merge' });
    expect(order).toEqual(['approve', 'label add']);
    expect(adopt).toHaveBeenCalledWith('o/r#5', true);
    expect(m.dispatcher.list()).toEqual([]);
    expect(m.refreshed).toEqual(['o/r#5']);
    expect(r.message).toContain('Approved');
  });

  // @req FR:reactor/actions/approve.bot.merge
  it('applies Autopilot again when someone else put it on, so the owner applied it last', async () => {
    const { m, order } = botBy({ hasLabel: vi.fn(async () => true) });
    await m.a.act('o/r#5', { kind: 'approve-merge' });
    expect(order).toEqual(['approve', 'label remove', 'label add']);
  });

  // @req FR:reactor/actions/approve.bot
  it('approves only, with no label and no takeover', async () => {
    const { m, order, adopt } = botBy();
    await m.a.act('o/r#5', { kind: 'approve' });
    expect(order).toEqual(['approve']);
    expect(adopt).not.toHaveBeenCalled();
  });

  // @req FR:reactor/actions/approve.bot
  it('approves a bot PR the owner already took over', async () => {
    const writer = stubWriter({ authoredBy: vi.fn(async () => ({ login: 'dependabot[bot]', bot: true, fork: false })) });
    const m = make({ writer: async () => writer, adopted: { adopt: vi.fn(), handOff: vi.fn(), adopted: () => ['o/r#5'] } });
    await m.a.act('o/r#5', { kind: 'approve' });
    expect(writer.approve).toHaveBeenCalled();
    await expect(m.a.act('o/r#5', { kind: 'autopilot' })).rejects.toMatchObject({ status: 409 });
  });

  // @req FR:reactor/actions/approve.bot.merge
  it('refuses Approve and merge on the PR of a person, and from Tori without the owner click', async () => {
    const person = make({ writer: async () => stubWriter({ authoredBy: vi.fn(async () => ({ login: 'other', bot: false, fork: false })) }) });
    await expect(person.a.act('o/r#5', { kind: 'approve-merge' })).rejects.toMatchObject({ status: 409 });
    await expect(botBy().m.a.act('o/r#5', { kind: 'approve-merge', source: 'tori' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('the people to assign', () => {
  // @req FR:reactor/actions/assign.pick
  it('lists the people who can be assigned in a repo, and refuses a name that is no repo', async () => {
    const m = make();
    (m.writer as unknown as { collaborators: unknown }).collaborators = vi.fn(async () => [{ login: 'dev', name: 'Dev' }]);
    expect(await m.a.collaborators('o/r')).toEqual([{ login: 'dev', name: 'Dev' }]);
    await expect(m.a.collaborators('bad name')).rejects.toMatchObject({ status: 400 });
  });
});

describe('actions store', () => {
  /**
   * @req FR:reactor/actions/set.input
   * @req FR:reactor/queue/$pr-action
   * @req FR:reactor/actions/set.one
   * @req FR:reactor/actions/set.store
   * @req FR:reactor/actions/set.store.atomic
   */
  it('keeps one saved action per PR in the file, and leaves no temp file', async () => {
    const { a, file, dir } = make();
    await a.act('o/r#1', { kind: 'review' });
    await a.act('o/r#1', { kind: 'snooze' });
    expect(a.get().actions.map((x) => x.kind)).toEqual(['snooze']);
    expect(JSON.parse(readFileSync(file, 'utf8')).actions).toHaveLength(1);
    expect(existsSync(join(dir, `actions.json.${process.pid}.tmp`))).toBe(false);
    a.clearAction('o/r#1');
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/set.store.shape
  // @req FR:reactor/queue/$pr-comment
  it('ignores a saved action that is not an action', () => {
    const { a, file } = make();
    writeFileSync(file, JSON.stringify({ actions: [{ key: 'o/r#1', kind: 'nuke', at: 'x' }, { key: 'o/r#2', kind: 'done', at: 'x' }, 5], comments: 'x' }));
    expect(a.get().actions.map((x) => x.key)).toEqual(['o/r#2']);
    writeFileSync(file, 'not json');
    expect(a.get()).toEqual({ actions: [], comments: [] });
  });
  // @req FR:reactor/actions/comment.coexist
  // @req FR:reactor/actions/comment.instruction
  it('keeps a comment and a saved action on one PR together', async () => {
    const { a } = make();
    a.setComment('o/r#1', { text: 'note' });
    await a.act('o/r#1', { kind: 'review' });
    expect(a.get().comments).toHaveLength(1);
    expect(a.get().actions).toHaveLength(1);
    a.setComment('o/r#1', { text: 'note 2' });
    expect(a.get().actions).toHaveLength(1);
  });
  // @req FR:reactor/chat/note.deliver
  it('tells the host about each saved note, keeps it saved when nothing delivers it, and keeps the delivery state in the file', () => {
    const { a } = make();
    const seen: string[] = [];
    a.onComment = (c) => { seen.push(c.text); };
    const c = a.setComment('o/r#1', { text: 'note' });
    expect(seen).toEqual(['note']);
    expect(a.get().comments[0]).toEqual(c);
    a.markComment?.('o/r#1', c.at, 'delivered');
    expect(a.get().comments[0]).toMatchObject({ text: 'note', delivery: 'delivered' });
    a.markComment?.('o/r#1', 'other-time', 'seen');
    expect(a.get().comments[0]!.delivery).toBe('delivered');
    a.onComment = () => { throw new Error('no'); };
    expect(() => a.setComment('o/r#1', { text: 'again' })).not.toThrow();
  });
  it('refuses an unknown kind and a bad key', async () => {
    const { a } = make();
    await expect(a.act('o/r#1', { kind: 'merge' })).rejects.toThrow(/not an action/);
    await expect(a.act('nope', { kind: 'done' })).rejects.toThrow(/not a PR/);
  });
  // @req FR:reactor/actions/comment.input
  // @req FR:reactor/actions/comment.edit
  it('replaces a comment on a second put and removes it on delete', () => {
    const { a } = make();
    a.setComment('o/r#1', { text: 'one' });
    a.setComment('o/r#1', { text: ' two ' });
    expect(a.get().comments.map((c) => c.text)).toEqual(['two']);
    expect(() => a.setComment('o/r#1', { text: '  ' })).toThrow();
    a.clearComment('o/r#1');
    expect(a.get().comments).toEqual([]);
  });
});

describe('act', () => {
  // @req FR:reactor/actions/snooze.until
  it('saves a snooze until the coming Monday and ignores a client until', async () => {
    const { a } = make();
    const r = await a.act('o/r#1', { kind: 'snooze', until: '2000-01-01' });
    expect(new Date(r.until!)).toEqual(new Date(2026, 11, 14));
    expect(r.message).toBe('Snoozed o / r 1 until Dec 14.');
    expect(a.get().actions[0]).toMatchObject({ key: 'o/r#1', kind: 'snooze', until: r.until });
  });
  // @req FR:reactor/actions/snooze.until.expire
  it('expires a snooze on read and tells the page when it ends', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 9, 10) });
    let t = new Date(2026, 11, 9, 10);
    const { a, relists } = make({ now: () => t });
    await a.act('o/r#1', { kind: 'snooze' });
    expect(a.get().actions).toHaveLength(1);
    t = new Date(2026, 11, 14, 0, 0, 1);
    expect(a.get().actions).toEqual([]);
    const before = relists.n;
    await vi.advanceTimersByTimeAsync(5 * 86_400_000);
    expect(relists.n).toBe(before + 1);
  });
  // @req FR:reactor/actions/refresh.threads
  it("queues a sweep on Refresh of a PR of the owner with open threads", async () => {
    const { a } = make();
    a.bind({ needsSweep: (key) => key === 'o/r#3' });
    // A read of Reactor itself starts nothing, or each run would start the next.
    expect((await a.act('o/r#3', { kind: 'refresh' })).message).toBe('Refreshed o / r 3.');
    expect(a.get().actions).toEqual([]);
    expect((await a.act('o/r#3', { kind: 'refresh', clicked: true })).message).toBe('Refreshed o / r 3 and queued a sweep for its open threads.');
    expect(a.get().actions.map((x) => x.kind)).toEqual(['sweep']);
  });
  // @req FR:reactor/actions/refresh.one
  it('reads one PR again for Done and for Refresh, and saves nothing', async () => {
    const { a, refreshed, writer } = make();
    expect((await a.act('o/r#2', { kind: 'done' })).message).toBe('Refreshed o / r 2.');
    await a.act('o/r#3', { kind: 'refresh' });
    expect(refreshed).toEqual(['o/r#2', 'o/r#3']);
    expect(a.get().actions).toEqual([]);
    expect(writer.approve).not.toHaveBeenCalled();
  });
  // @req FR:reactor/actions/set.result.error
  it('answers a failed read with a message', async () => {
    const { a } = make({ refresh: async () => { throw new Error('GitHub rate limit reached. Retry at 10:15.'); } });
    await expect(a.act('o/r#2', { kind: 'refresh' })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('rate limit') });
  });
  // @req FR:reactor/actions/approve.review
  it('approves through the writer, reads the PR again, and saves nothing', async () => {
    const { a, writer, refreshed } = make();
    const r = await a.act('o/r#4', { kind: 'approve' });
    expect(writer.approve).toHaveBeenCalledWith('o/r', 4);
    expect(r.message).toBe('Approved o / r 4.');
    expect(refreshed).toEqual(['o/r#4']);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/pin
  it('pins and unpins a PR at once, with no GitHub call and no agent, and reads the list again', async () => {
    const pinned: string[] = [];
    const { a, writer, dispatcher, relists } = make({ pins: { set: (k: string, on: boolean) => { if (on) pinned.push(k); else pinned.splice(pinned.indexOf(k), 1); }, has: (k: string) => pinned.includes(k) } as never });
    const r = await a.act('o/r#4', { kind: 'pin', op: 'add' });
    expect(r.message).toBe('Pinned o / r 4.');
    expect(pinned).toEqual(['o/r#4']);
    expect((await a.act('o/r#4', { kind: 'pin', op: 'remove' })).message).toBe('Unpinned o / r 4.');
    expect(pinned).toEqual([]);
    expect(writer.setLabel).not.toHaveBeenCalled();
    expect(dispatcher.list()).toHaveLength(0);
    expect(a.get().actions).toEqual([]);
    expect(relists.n).toBe(2);
  });
  // @req FR:reactor/actions/draft.confirm
  it('asks the owner to confirm an AI action on a PR with a draft review, and queues it once the owner confirms', async () => {
    const { a, dispatcher } = make();
    a.bind({ draftReview: (k) => k === 'o/r#4' });
    await expect(a.act('o/r#4', { kind: 'review' })).rejects.toMatchObject({ status: 409, detail: { confirm: 'draft-review' }, message: expect.stringContaining('draft review') });
    expect(dispatcher.list()).toHaveLength(0);
    await a.act('o/r#4', { kind: 'review', confirm: true });
    expect(dispatcher.list()).toHaveLength(1);
    await a.act('o/r#5', { kind: 'review' });
    expect(dispatcher.list()).toHaveLength(2);
  });
  // @req FR:reactor/actions/draft.confirm
  it('never asks to confirm Autopilot for a draft review, and queues its sweep; every other AI kind still asks', async () => {
    const { a, dispatcher } = make();
    a.bind({ draftReview: () => true });
    const r = await a.act('o/r#4', { kind: 'autopilot' });
    expect(r.label).toBeTruthy();
    expect(dispatcher.list()).toMatchObject([{ key: 'o/r#4', kind: 'sweep', origin: 'autopilot' }]);
    for (const kind of ['sweep', 'review', 'assist']) await expect(a.act('o/r#5', { kind } as never)).rejects.toMatchObject({ status: 409, detail: { confirm: 'draft-review' } });
  });
  // @req FR:reactor/sweep-driver/wip.start
  // @req FR:reactor/sweep-driver/wip.end
  // @req FR:reactor/sweep-driver/wip.cost
  it('adds and drops a label for a run with no PR re-read, and answers whether Reactor added it', async () => {
    const ensureLabel = vi.fn(async () => ({ label: 'WIP', added: true }));
    const setLabel = vi.fn(async () => ({ label: 'WIP', added: false }));
    const writer = stubWriter({ ensureLabel, setLabel });
    const { a, refreshed } = make({ writer: async () => writer });
    expect(await a.ensureLabel('o/r#4', 'WIP')).toEqual({ added: true });
    expect(ensureLabel).toHaveBeenCalledWith('o/r', 4, 'WIP');
    await a.dropLabel('o/r#4', 'WIP', { reread: false });
    expect(setLabel).toHaveBeenCalledWith('o/r', 4, 'autopilot', 'remove', 'WIP');
    expect(refreshed).toEqual([]);
    await a.dropLabel('o/r#4', 'WIP');
    expect(refreshed).toEqual(['o/r#4']);
  });
  // @req FR:reactor/actions/ready
  it('takes a draft PR out of draft through the writer, reads the PR again, and saves nothing', async () => {
    const markReady = vi.fn(async () => undefined);
    const writer = stubWriter({ markReady });
    const { a, refreshed } = make({ writer: async () => writer });
    const r = await a.act('o/r#4', { kind: 'ready' });
    expect(markReady).toHaveBeenCalledWith('o/r', 4);
    expect(r.message).toBe('Took o / r 4 out of draft.');
    expect(refreshed).toEqual(['o/r#4']);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/ready
  it('passes the refusal of a PR that is no draft or that the owner cannot edit, and reads nothing again', async () => {
    const markReady = vi.fn(async () => { throw new WriteError(409, 'o / r 4 is not a draft.'); });
    const { a, refreshed } = make({ writer: async () => stubWriter({ markReady }) });
    await expect(a.act('o/r#4', { kind: 'ready' })).rejects.toMatchObject({ status: 409, message: 'o / r 4 is not a draft.' });
    expect(refreshed).toEqual([]);
  });
  // @req FR:reactor/actions/request-changes
  // @req FR:reactor/actions/request-changes.identity
  it('submits a Request changes review through the writer, with the body the owner confirmed or a default that names the open comments, and reads the PR again', async () => {
    const requestChanges = vi.fn(async () => undefined);
    const writer = stubWriter({ requestChanges });
    const { a, refreshed } = make({ writer: async () => writer });
    const r = await a.act('o/r#4', { kind: 'request-changes' });
    expect(requestChanges).toHaveBeenLastCalledWith('o/r', 4, expect.stringMatching(/^🤖 \[AI\] .*earlier comments/));
    expect(r.message).toBe('Requested changes on o / r 4.');
    await a.act('o/r#4', { kind: 'request-changes', body: 'Fix the null check first.' });
    expect(requestChanges).toHaveBeenLastCalledWith('o/r', 4, 'Fix the null check first.');
    expect(refreshed).toEqual(['o/r#4', 'o/r#4']);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/approve.review.own
  it('passes on the reason GitHub gives, and changes nothing', async () => {
    const writer = stubWriter({ approve: vi.fn(async () => { throw new WriteError(422, 'Can not approve your own pull request'); }) });
    const { a, refreshed } = make({ writer: async () => writer });
    await expect(a.act('o/r#4', { kind: 'approve' })).rejects.toMatchObject({ status: 409, message: 'Can not approve your own pull request' });
    expect(refreshed).toEqual([]);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/label.toggle
  // @req FR:reactor/actions/label.undo
  // @req FR:reactor/sweep-driver/stale.wip
  it('takes a label off a PR by its name, and reads the PR again', async () => {
    const { a, writer, refreshed } = make();
    expect(await a.dropLabel('o/r#6', 'Status: WIP')).toBe(true);
    expect(writer.setLabel).toHaveBeenLastCalledWith('o/r', 6, 'autopilot', 'remove', 'Status: WIP');
    expect(refreshed).toContain('o/r#6');
  });
  it('sets the label of each flag kind, with the op the page sends', async () => {
    const { a, writer, refreshed } = make();
    for (const kind of ['live', 'blocker', 'priority', 'stretch']) {
      const r = await a.act('o/r#6', { kind, op: 'add' });
      expect(r).toMatchObject({ label: `L-${kind}`, added: true, message: `Added L-${kind} to o / r 6.` });
    }
    const r = await a.act('o/r#6', { kind: 'blocker', op: 'remove' });
    expect(r).toMatchObject({ added: false, message: 'Removed L-blocker from o / r 6.' });
    expect(writer.setLabel).toHaveBeenLastCalledWith('o/r', 6, 'blocker', 'remove');
    await a.act('o/r#6', { kind: 'priority', op: 'add', replaces: 'blocker' });
    expect(writer.setLabel).toHaveBeenLastCalledWith('o/r', 6, 'priority', 'add', undefined, 'blocker');
    await a.act('o/r#6', { kind: 'live', op: 'sideways' });
    expect(writer.setLabel).toHaveBeenLastCalledWith('o/r', 6, 'live', undefined);
    expect(refreshed).toHaveLength(7);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/label.name.missing
  it('shows why a label cannot be set, and does not read or save', async () => {
    const writer = stubWriter({ setLabel: vi.fn(async () => { throw new WriteError(404, 'o/r has no label "Release: Blocker ⛔". Add the label to the repo first.'); }) });
    const { a, refreshed } = make({ writer: async () => writer });
    await expect(a.act('o/r#6', { kind: 'blocker' })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('has no label') });
    expect(refreshed).toEqual([]);
  });
  it('keeps a step that worked when the read after it fails', async () => {
    const { a, writer } = make({ refresh: async () => { throw new Error('down'); } });
    expect((await a.act('o/r#6', { kind: 'stretch' })).added).toBe(true);
    expect(writer.setLabel).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/actions/dispatch.record
  // @req FR:reactor/actions/dispatch.command
  it('records a request for review, sweep, and assist, with the command of the repo class', async () => {
    const { a, dispatcher, writer } = make({ settings: () => ({ 'queue.repo-commands': JSON.stringify({ 'o/r': { review: '/mine {pr}' }, 'o/y': { update: '/up {pr}' } }) }) });
    const r = await a.act('o/r#7', { kind: 'review' });
    expect(r.message).toBe('Queued a review of o / r 7.');
    expect(r.request).toMatchObject({ kind: 'review', repoClass: 'catalyst', command: '/catalyst:pr-review 7 autonomous', status: 'queued' });
    await a.act('o/r#8', { kind: 'sweep' });
    (writer.repoInfo as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ catalyst: false, labels: {} });
    await a.act('o/x#9', { kind: 'sweep' });
    await a.act('o/r#10', { kind: 'assist' });
    // A repo with no Sweep: Update on an authored PR, Review on any other. @req FR:reactor/actions/dispatch.command.sweep
    (writer.repoInfo as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ catalyst: false, labels: {} });
    (writer.authored as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true);
    await a.act('o/y#12', { kind: 'sweep' });
    expect(dispatcher.list().map((q) => [q.key, q.kind, q.repoClass, q.command?.split(' autonomous')[0]])).toEqual([
      ['o/r#7', 'review', 'catalyst', '/catalyst:pr-review 7'], ['o/r#8', 'sweep', 'catalyst', '/catalyst:pr-sweep 8'], ['o/x#9', 'sweep', 'other', '/pr-review 9'], ['o/r#10', 'assist', 'catalyst', undefined], ['o/y#12', 'sweep', 'other', '/up 12'],
    ]);
    expect(a.get().actions.map((x) => [x.key, x.kind])).toEqual([['o/r#7', 'review'], ['o/r#8', 'sweep'], ['o/x#9', 'sweep'], ['o/r#10', 'assist'], ['o/y#12', 'sweep']]);
  });
  // @req FR:reactor/actions/run-now
  it('queues the next AI action of the PR as an owner request for Run now: a review by its group, a sweep by default', async () => {
    const { a, dispatcher } = make();
    a.bind({ nextKind: (key) => (key === 'o/r#7' ? 'review' : undefined) });
    await a.act('o/r#7', { kind: 'run-now' } as never);
    await a.act('o/r#8', { kind: 'run-now' } as never);
    expect(dispatcher.list().map((q) => [q.key, q.kind, q.status])).toEqual([['o/r#7', 'review', 'queued'], ['o/r#8', 'sweep', 'queued']]);
  });
  // @req FR:reactor/chat/activity.detail
  it('records what started a request: a click, Run now, and Tori', async () => {
    const { a, dispatcher } = make();
    await a.act('o/r#1', { kind: 'review' });
    await a.act('o/r#2', { kind: 'run-now' } as never);
    await a.act('o/r#3', { kind: 'sweep', source: 'tori' } as never);
    expect(dispatcher.list().map((q) => [q.key, q.origin])).toEqual([['o/r#1', 'owner'], ['o/r#2', 'run-now'], ['o/r#3', 'tori']]);
  });
  it('does not queue a second request, and cancels the open one when the mark is cleared', async () => {
    const { a, dispatcher } = make();
    await a.act('o/r#7', { kind: 'review' });
    await a.act('o/r#7', { kind: 'review' });
    expect(dispatcher.list()).toHaveLength(1);
    a.clearAction('o/r#7');
    expect(dispatcher.list()[0]?.status).toBe('cancelled');
    expect(a.get().actions).toEqual([]);
  });
  it('adds the Autopilot label, then queues a sweep', async () => {
    const { a, writer, dispatcher } = make({ autopilotLabel: () => 'Custom AP' });
    const r = await a.act('o/r#11', { kind: 'autopilot' });
    expect(writer.setLabel).toHaveBeenCalledWith('o/r', 11, 'autopilot', 'add', 'Custom AP');
    expect(r.message).toBe('Added L-autopilot to o / r 11 and queued a sweep.');
    expect(dispatcher.list().map((q) => q.kind)).toEqual(['sweep']);
  });
  // @req FR:reactor/actions/assign
  it('hands a PR off with one GitHub write, drops Reactor work for it, remembers the hand-off, and takes it back with one more', async () => {
    const assign = vi.fn(async () => undefined);
    const writer = stubWriter({ assign, me: vi.fn(async () => 'me') });
    const handOff = vi.fn(); const adopt = vi.fn(); const release = vi.fn();
    const { a, refreshed } = make({ writer: async () => writer, adopted: { handOff, adopt } });
    a.bind({ release });
    const r = await a.act('o/r#4', { kind: 'hand-off', assignee: 'dev-1' });
    expect(assign).toHaveBeenLastCalledWith('o/r', 4, ['dev-1']);
    expect(r.message).toBe('Handed o / r 4 off to dev-1.');
    expect(handOff).toHaveBeenLastCalledWith('o/r#4', true, 'dev-1');
    expect(release).toHaveBeenCalledWith('o/r#4');
    const back = await a.act('o/r#4', { kind: 'assign-back' });
    expect(assign).toHaveBeenLastCalledWith('o/r', 4, ['me']);
    expect(back.message).toBe('Assigned o / r 4 to you.');
    expect(handOff).toHaveBeenLastCalledWith('o/r#4', false);
    expect(refreshed).toEqual(['o/r#4', 'o/r#4']);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/assign
  it('refuses a hand-off with no person or a bad login, and passes on a refusal of GitHub', async () => {
    const assign = vi.fn(async () => { throw new WriteError(403, 'GitHub did not assign dev to o / r 4.'); });
    const { a } = make({ writer: async () => stubWriter({ assign, me: vi.fn(async () => 'me') }) });
    await expect(a.act('o/r#4', { kind: 'hand-off' })).rejects.toMatchObject({ status: 400 });
    await expect(a.act('o/r#4', { kind: 'hand-off', assignee: 'a b; rm' })).rejects.toMatchObject({ status: 400 });
    await expect(a.act('o/r#4', { kind: 'hand-off', assignee: 'dev' })).rejects.toMatchObject({ status: 409, message: 'GitHub did not assign dev to o / r 4.' });
    expect(assign).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/actions/assign.fork
  it('refuses to take over or hand off a PR from a fork with a plain reason, and writes nothing', async () => {
    const assign = vi.fn(async () => undefined);
    const { a } = make({ writer: async () => stubWriter({ assign, me: vi.fn(async () => 'me'), authoredBy: vi.fn(async () => ({ login: 'dev', bot: false, fork: true })) }) });
    await expect(a.act('o/r#6', { kind: 'assign-me' })).rejects.toMatchObject({ status: 403, message: expect.stringContaining('comes from a fork') });
    await expect(a.act('o/r#6', { kind: 'hand-off', assignee: 'dev' })).rejects.toMatchObject({ status: 403 });
    expect(assign).not.toHaveBeenCalled();
  });
  // @req FR:reactor/sweep-driver/bot.rebase
  // @req FR:reactor/actions/bot.rebase.scope
  it('asks Dependabot with a comment and Renovate with the rebase label, and refuses a fork', async () => {
    const comment = vi.fn(async () => undefined); const refreshLabel = vi.fn(async () => undefined);
    const ok = make({ writer: async () => stubWriter({ comment, refreshLabel }) });
    await ok.a.botRebase('o/r#7', 'dependabot[bot]');
    expect(comment).toHaveBeenCalledWith('o/r', 7, '@dependabot rebase');
    await ok.a.botRebase('o/r#7', 'renovate[bot]');
    expect(refreshLabel).toHaveBeenCalledWith('o/r', 7, 'rebase');
    const fork = make({ writer: async () => stubWriter({ comment, authoredBy: vi.fn(async () => ({ login: 'dependabot[bot]', bot: true, fork: true })) }) });
    await expect(fork.a.botRebase('o/r#7', 'dependabot[bot]')).rejects.toMatchObject({ status: 403 });
    expect(comment).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/actions/bot.rebase.scope
  it('refuses to ask a bot that is not Dependabot or Renovate, and writes nothing', async () => {
    const comment = vi.fn(async () => undefined); const refreshLabel = vi.fn(async () => undefined);
    const { a } = make({ writer: async () => stubWriter({ comment, refreshLabel }) });
    for (const bot of ['github-actions[bot]', 'copilot[bot]', 'dependabot-evil[bot]', 'someone']) await expect(a.botRebase('o/r#7', bot)).rejects.toMatchObject({ status: 400 });
    expect(comment).not.toHaveBeenCalled();
    expect(refreshLabel).not.toHaveBeenCalled();
  });
  // @req FR:reactor/queue/rows.adopted
  it('marks a bot PR as the owner own when GitHub will not assign it, and refuses the same refusal for a person PR', async () => {
    const refuse = vi.fn(async () => { throw new WriteError(403, 'Not allowed.'); });
    const adopt = vi.fn();
    const bot = make({ writer: async () => stubWriter({ assign: refuse, me: vi.fn(async () => 'me'), authoredBy: vi.fn(async () => ({ login: 'dependabot[bot]', bot: true })) }), adopted: { adopt, handOff: vi.fn() } });
    const r = await bot.a.act('o/r#5', { kind: 'assign-me' });
    expect(adopt).toHaveBeenCalledWith('o/r#5', true);
    expect(r.message).toContain('Assign yourself on GitHub too');
    const person = make({ writer: async () => stubWriter({ assign: refuse, me: vi.fn(async () => 'me'), authoredBy: vi.fn(async () => ({ login: 'dev', bot: false })) }), adopted: { adopt, handOff: vi.fn() } });
    await expect(person.a.act('o/r#5', { kind: 'assign-me' })).rejects.toMatchObject({ status: 409 });
    expect(adopt).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/sweep-driver/switch.untrusted.bots
  it('records a takeover when GitHub assigns a bot PR, and none for the PR of a person', async () => {
    for (const [bot, times] of [[true, 1], [false, 0]] as const) {
      const adopt = vi.fn();
      const x = make({ writer: async () => stubWriter({ assign: vi.fn(async () => undefined), me: vi.fn(async () => 'me'), authoredBy: vi.fn(async () => ({ login: bot ? 'dependabot[bot]' : 'dev', bot })) }), adopted: { adopt, handOff: vi.fn() } });
      await x.a.act('o/r#5', { kind: 'assign-me' });
      expect(adopt).toHaveBeenCalledTimes(times);
    }
  });
  // @req FR:reactor/actions/autopilot.ready
  it('takes a draft out of draft before it adds the Autopilot label, and writes one result that says both', async () => {
    const order: string[] = [];
    const writer = stubWriter({ markReady: vi.fn(async () => { order.push('ready'); }), setLabel: vi.fn(async () => { order.push('label'); return { label: 'Autopilot', added: true }; }) });
    const { a, dispatcher } = make({ writer: async () => writer });
    const r = await a.act('o/r#12', { kind: 'autopilot' });
    expect(order).toEqual(['ready', 'label']);
    expect(r).toMatchObject({ ready: true, message: 'Took o / r 12 out of draft, added Autopilot, and queued a sweep.' });
    expect(dispatcher.list()).toHaveLength(1);
  });
  // @req FR:reactor/actions/autopilot.ready
  it('skips the ready step for a PR that is no draft, and adds no label when the owner cannot edit the PR', async () => {
    const a1 = make({ writer: async () => stubWriter() });
    expect((await a1.a.act('o/r#13', { kind: 'autopilot' })).ready).toBeUndefined();
    const setLabel = vi.fn(async () => ({ label: 'Autopilot', added: true }));
    const writer = stubWriter({ setLabel, markReady: vi.fn(async () => { throw new WriteError(403, 'You cannot edit o / r 14, so you cannot mark it ready.'); }) });
    const { a, dispatcher } = make({ writer: async () => writer });
    await expect(a.act('o/r#14', { kind: 'autopilot' })).rejects.toMatchObject({ status: 403, message: 'You cannot edit o / r 14, so you cannot mark it ready. Autopilot was not added.' });
    expect(setLabel).not.toHaveBeenCalled();
    expect(dispatcher.list()).toHaveLength(0);
  });
  // @req FR:reactor/actions/set.kinds.autopilot
  it('refuses autopilot in a repo without the Autopilot label, and no other kind', async () => {
    const { a, writer } = make({ autopilotAvailable: async (repo) => repo !== 'xerilium/off' });
    await expect(a.act('xerilium/off#3', { kind: 'autopilot' })).rejects.toMatchObject({ status: 409, message: "Autopilot isn't available in this repo." });
    expect(writer.setLabel).not.toHaveBeenCalled();
    author = 'other';
    await expect(a.act('xerilium/off#3', { kind: 'approve' })).resolves.toBeTruthy();
    author = 'dev';
    await expect(a.act('xerilium/on#3', { kind: 'autopilot' })).resolves.toBeTruthy();
  });
  // @req FR:reactor/actions/set.kinds.autopilot
  it('takes the Autopilot check the store binds, and counts a failed check as available', async () => {
    const { a } = make();
    a.bind({ autopilotAvailable: async () => false });
    await expect(a.act('o/r#3', { kind: 'autopilot' })).rejects.toBeInstanceOf(ActionError);
    a.bind({ autopilotAvailable: async () => { throw new Error('down'); } });
    await expect(a.act('o/r#3', { kind: 'autopilot' })).resolves.toBeTruthy();
  });
  it('refuses a second action on a PR while the first runs', async () => {
    let free!: () => void;
    const writer = stubWriter({ approve: vi.fn(() => new Promise<void>((ok) => { free = ok; })) });
    const { a } = make({ writer: async () => writer });
    const first = a.act('o/r#4', { kind: 'approve' });
    await vi.waitFor(() => expect(writer.approve).toHaveBeenCalled());
    await expect(a.act('o/r#4', { kind: 'stretch' })).rejects.toMatchObject({ status: 409 });
    free();
    await first;
    await expect(a.act('o/r#4', { kind: 'stretch' })).resolves.toBeTruthy();
  });
  it('answers a plain message when there is no sign-in', async () => {
    const { a } = make({ writer: async () => { throw new Error('No GitHub token. Set GITHUB_TOKEN or run `gh auth login`.'); } });
    await expect(a.act('o/r#4', { kind: 'approve' })).rejects.toMatchObject({ status: 401, message: expect.stringContaining('No GitHub token') });
  });
  // @req FR:reactor/actions/approve.nomerge
  it('writes to GitHub only through the writer, and only the two steps it offers', async () => {
    const calls: string[] = [];
    const real = new GitHubWriter('tok', async (url, init) => {
      calls.push(`${init.method} ${url.replace('https://api.github.com', '')}`);
      const ok = (x: unknown) => ({ ok: true, status: 200, json: async () => x });
      if (url.endsWith('/pulls/4')) return ok({ user: { login: 'other' } });
      if (url.endsWith('/user')) return ok({ login: 'dev' });
      if (url.endsWith('/labels?per_page=100')) return ok([]);
      if (url.includes('/labels/')) return ok({ name: 'Release: Blocker ⛔' });
      return init.method === 'GET' ? { ok: false, status: 404, json: async () => ({}) } : ok({});
    });
    const { a } = make({ writer: async () => real });
    await a.act('o/r#4', { kind: 'approve' });
    await a.act('o/r#4', { kind: 'blocker' });
    const writes = calls.filter((c) => !c.startsWith('GET '));
    expect(writes).toEqual(['POST /repos/o/r/pulls/4/reviews', 'POST /repos/o/r/issues/4/labels']);
    expect(writes.join(' ')).not.toMatch(/merge|close|comments/);
  });
});

describe('routes', () => {
  const start = async (over: Partial<Parameters<typeof createActions>[0]> = {}) => {
    const dir = tmp();
    const m = make({ autopilotAvailable: async (repo) => repo !== 'o/off', ...over });
    let relists = 0;
    const store = { ...createStore({ read: async () => list, ttlMs: 60_000, now: Date.now }) };
    store.relist = async () => { relists++; };
    host = await startHost({ store, extras: { actions: m.a, stateFile: join(dir, 's.json'), bannersFile: join(dir, 'b.json') }, port: 0 });
    const u = (p: string) => `${host!.origin}${p}`;
    return { ...m, u, dir, relistCount: () => relists };
  };
  const put = (url: string, body: unknown) => fetch(url, { method: 'PUT', body: JSON.stringify(body) });
  /**
   * @req FR:reactor/actions/set.@http
   * @req FR:reactor/actions/set.@http.list
   * @req FR:reactor/actions/set.@http.put
   * @req FR:reactor/actions/set.@http.clear
   */
  it('puts a snooze, lists it, and clears it, and rebuilds the queue each time', async () => {
    const { u, relistCount } = await start();
    const r = await put(u('/api/actions/o/r/5'), { kind: 'snooze' });
    expect(r.status).toBe(200);
    expect((await r.json()).message).toMatch(/^Snoozed o \/ r 5 until /);
    expect((await (await fetch(u('/api/actions'))).json()).actions).toHaveLength(1);
    expect((await fetch(u('/api/actions/o/r/5'), { method: 'DELETE' })).status).toBe(204);
    expect((await (await fetch(u('/api/actions'))).json()).actions).toEqual([]);
    expect(relistCount()).toBe(2);
  });
  // @req FR:reactor/actions/set.result
  it('answers the result of a label action', async () => {
    const { u, writer } = await start();
    const r = await put(u('/api/actions/o/r/6'), { kind: 'priority', op: 'add' });
    expect(await r.json()).toMatchObject({ key: 'o/r#6', kind: 'priority', label: 'L-priority', added: true });
    expect(writer.setLabel).toHaveBeenCalledWith('o/r', 6, 'priority', 'add');
  });
  // @req FR:reactor/actions/set.result.error
  it('answers 409 with a plain message when the step is refused, and 400 for a bad kind', async () => {
    const { u } = await start();
    const r = await put(u('/api/actions/o/off/5'), { kind: 'autopilot' });
    expect(r.status).toBe(409);
    expect((await r.json()).message).toBe("Autopilot isn't available in this repo.");
    expect((await put(u('/api/actions/o/r/5'), { kind: 'x' })).status).toBe(400);
    expect((await put(u('/api/actions/o/r/abc'), { kind: 'done' })).status).toBe(404);
  });
  it('has no run route, since every action acts when it is picked', async () => {
    const { u } = await start();
    expect((await fetch(u('/api/actions/run'), { method: 'POST' })).status).toBe(404);
  });
  it('caps the body size and rejects bad JSON', async () => {
    const { u } = await start();
    expect((await put(u('/api/comments/o/r/1'), { text: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await fetch(u('/api/comments/o/r/1'), { method: 'PUT', body: '{' })).status).toBe(400);
  });
  // @req FR:reactor/actions/comment.@http
  it('puts and deletes a comment', async () => {
    const { u } = await start();
    expect((await put(u('/api/comments/o/r/1'), { text: 'do it' })).status).toBe(200);
    expect((await (await fetch(u('/api/actions'))).json()).comments[0].text).toBe('do it');
    expect((await fetch(u('/api/comments/o/r/1'), { method: 'DELETE' })).status).toBe(204);
  });
  /**
   * @req FR:reactor/queue-feed/banners
   * @req FR:reactor/queue-feed/banners.@http
   * @req FR:reactor/queue-feed/banners.store
   */
  it('serves the banners of the file on each request', async () => {
    const { u, dir } = await start();
    expect(await (await fetch(u('/api/banners'))).json()).toEqual([]);
    writeFileSync(join(dir, 'b.json'), JSON.stringify([{ sev: 'warning', title: 'CI is down', detail: ['Runners fail.'], prs: ['o/r#1'] }]));
    expect(await (await fetch(u('/api/banners'))).json()).toEqual([{ sev: 'warning', title: 'CI is down', detail: ['Runners fail.'], prs: ['o/r#1'] }]);
    writeFileSync(join(dir, 'b.json'), '[]');
    expect(await (await fetch(u('/api/banners'))).json()).toEqual([]);
    expect((await fetch(u('/api/banners'), { method: 'POST' })).status).toBe(405);
  });
  it('rejects a foreign origin', async () => {
    const { u } = await start();
    expect((await fetch(u('/api/actions'), { headers: { Origin: 'http://evil.test' } })).status).toBe(403);
  });
  /**
   * @req FR:reactor/queue-feed/fresh.@http.state
   * @req FR:reactor/queue-feed/fresh.@http.state.store
   * @req FR:reactor/queue-feed/fresh.@http.state.shape
   */
  it('saves and returns the page state, and answers {} when it is missing or not an object', async () => {
    const { u, dir } = await start();
    expect(await (await fetch(u('/api/state'))).json()).toEqual({});
    expect((await put(u('/api/state'), { open: { a: true } })).status).toBe(204);
    expect(await (await fetch(u('/api/state'))).json()).toEqual({ open: { a: true } });
    expect((await put(u('/api/state'), [1])).status).toBe(400);
    writeFileSync(join(dir, 's.json'), '[1]');
    expect(await (await fetch(u('/api/state'))).json()).toEqual({});
  });
});

describe('banners file', () => {
  const read = (v: unknown) => { const f = join(tmp(), 'b.json'); writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); return readBanners(f); };
  // @req FR:reactor/queue-feed/banners.empty
  it('answers an empty array when the file is missing or not an array', () => {
    expect(readBanners(join(tmp(), 'none.json'))).toEqual([]);
    expect(read({ sev: 'info', title: 'x' })).toEqual([]);
    expect(read('not json')).toEqual([]);
  });
  // @req FR:reactor/queue-feed/banners.shape
  // @req FR:reactor/queue-feed/$banner
  it('ignores an entry with no title or no known severity', () => {
    expect(read([{ sev: 'info' }, { title: 'x' }, { sev: 'loud', title: 'y' }, { sev: 'critical', title: 'ok', detail: ['a', 3], prs: ['o/r#1', 2] }, 4, null]))
      .toEqual([{ sev: 'critical', title: 'ok', detail: ['a'], prs: ['o/r#1'] }]);
  });
});

describe('safe keys', () => {
  // @req FR:reactor/sweep-driver/run.worktree.repo
  it('refuses a key whose owner or repo is . or .. or holds other signs', () => {
    const a = (key: string) => isAction({ key, kind: 'snooze', at: '2026-12-17T10:00:00Z' });
    expect(a('o/r.js#1')).toBe(true);
    expect(a('../r#1')).toBe(false);
    expect(a('o/..#1')).toBe(false);
    expect(a('o/.#1')).toBe(false);
    expect(a('o/r x#1')).toBe(false);
  });
});

describe('atomic writes', () => {
  // @req FR:reactor/queue-feed/fresh.userdir.atomic
  it('retries a rename another program holds, up to 5 times, and throws any other error at once', () => {
    let n = 0;
    const waits: number[] = [];
    renameRetry('a', 'b', () => { if (n++ < 2) throw Object.assign(new Error('held'), { code: 'EPERM' }); }, (ms) => waits.push(ms));
    expect(n).toBe(3);
    expect(waits).toEqual([50, 100]);
    let m = 0;
    expect(() => renameRetry('a', 'b', () => { m++; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }, () => undefined)).toThrow('busy');
    expect(m).toBe(6);
    let k = 0;
    expect(() => renameRetry('a', 'b', () => { k++; throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }, () => undefined)).toThrow('gone');
    expect(k).toBe(1);
  });
});

// @req FR:reactor/actions/re-request-review
describe('asking for a review again', () => {
  it('asks the reviewers again with one GitHub write by the owner, and reads the PR again', async () => {
    const requestReview = vi.fn(async () => ['Roland']);
    const { a, refreshed } = make({ writer: async () => stubWriter({ requestReview }) });
    const r = await a.act('o/r#4', { kind: 're-request-review' });
    expect(requestReview).toHaveBeenCalledWith('o/r', 4);
    expect(r.message).toBe('Asked Roland to review o / r 4 again.');
    expect(refreshed.length).toBeGreaterThan(0);
  });
  it('says plainly when no reviewer asked for changes', async () => {
    const { a } = make({ writer: async () => stubWriter({ requestReview: vi.fn(async () => []) }) });
    const r = await a.act('o/r#4', { kind: 're-request-review' });
    expect(r.message).toBe('No reviewer asked for changes on o / r 4, so nobody was asked.');
  });
});

describe('who may be approved and who may have Autopilot', () => {
  // @req FR:reactor/actions/author.rule
  it('blocks Autopilot on the PR of someone else, and approve and request changes on the PR of the owner, with a plain reason and no write', async () => {
    const { a, writer, dispatcher } = make();
    author = 'other';
    await expect(a.act('o/r#5', { kind: 'autopilot' })).rejects.toMatchObject({ status: 409, message: 'Blocked: Autopilot is only for your own PRs. o / r 5 is by someone else.' });
    author = 'dev';
    await expect(a.act('o/r#6', { kind: 'approve' })).rejects.toMatchObject({ status: 409, message: 'Blocked: You cannot approve your own PR. o / r 6 is yours.' });
    await expect(a.act('o/r#6', { kind: 'request-changes' })).rejects.toMatchObject({ status: 409, message: 'Blocked: You cannot request changes on your own PR. o / r 6 is yours.' });
    expect(writer.setLabel).not.toHaveBeenCalled();
    expect(writer.approve).not.toHaveBeenCalled();
    expect(dispatcher.list()).toEqual([]);
    expect(a.get().actions).toEqual([]);
  });
  it('lets the owner approve the PR of someone else and add Autopilot to their own, and counts an adopted PR as the own', async () => {
    const { a, writer } = make({ adopted: { adopt: () => undefined, handOff: () => undefined, adopted: () => ['o/r#9'] } });
    author = 'other';
    await expect(a.act('o/r#4', { kind: 'approve' })).resolves.toBeTruthy();
    await expect(a.act('o/r#9', { kind: 'autopilot' })).resolves.toBeTruthy();
    expect(writer.approve).toHaveBeenCalledWith('o/r', 4);
    await expect(a.act('o/r#9', { kind: 'approve' })).rejects.toMatchObject({ message: expect.stringMatching(/^Blocked: You cannot approve your own PR/) });
  });
});

describe('Loop on the PRs of the owner', () => {
  // @req FR:reactor/actions/draft.confirm
  // @req FR:reactor/actions/loop.cost.host
  it('takes each confirm on its own: the cost note of a Loop does not skip the draft review', async () => {
    const { a, dispatcher } = make();
    author = 'dev';
    a.bind({ draftReview: () => true });
    await expect(a.act('o/r#5', { kind: 'loop', confirm: 'loop-cost' } as never)).rejects.toMatchObject({ status: 409, detail: { confirm: 'draft-review' } });
    expect(dispatcher.list()).toHaveLength(0);
    await a.act('o/r#5', { kind: 'loop', confirm: ['loop-cost', 'draft-review'] } as never);
    expect(dispatcher.list()).toHaveLength(1);
  });
  // @req FR:reactor/actions/loop.cost.host
  it('shows the cost note again after a draft review was declined, because no Loop started', async () => {
    const { a, dispatcher } = make();
    author = 'dev';
    a.bind({ draftReview: () => true });
    await expect(a.act('o/r#5', { kind: 'loop', confirm: 'loop-cost' } as never)).rejects.toMatchObject({ status: 409, detail: { confirm: 'draft-review' } });
    await expect(a.act('o/r#5', { kind: 'loop' })).rejects.toMatchObject({ status: 409, detail: { confirm: 'loop-cost' } });
    expect(dispatcher.list()).toHaveLength(0);
    await a.act('o/r#5', { kind: 'loop', confirm: ['loop-cost', 'draft-review'] } as never);
    expect(dispatcher.list()).toHaveLength(1);
    // A Loop started, so the note is done for the session.
    a.bind({ draftReview: () => false });
    await expect(a.act('o/r#6', { kind: 'loop' })).resolves.toBeTruthy();
  });
  // @req FR:reactor/actions/loop.run
  // @req FR:reactor/actions/loop.command
  it('queues one loop request with the loop command, the owner as origin, and no Autopilot', async () => {
    const { a, dispatcher } = make();
    author = 'dev';
    const r = await a.act('o/r#5', { kind: 'loop', confirm: true });
    expect(r.request).toMatchObject({ kind: 'loop', origin: 'owner', command: '/catalyst:pr-loop 5' });
    expect(r.request?.then).toBeUndefined();
    // One Loop for each PR: a second click is the same request. @req FR:reactor/actions/loop.run
    await a.act('o/r#5', { kind: 'loop', confirm: true });
    expect(dispatcher.list().filter((x) => x.kind === 'loop')).toHaveLength(1);
  });
  // @req FR:reactor/actions/dispatch.command.loop
  it('queues the bundled guidance as the command of a Loop in a repo with no Catalyst and no loop command', async () => {
    const { a } = make({ writer: async () => stubWriter({ repoInfo: vi.fn(async () => ({ catalyst: false, labels: {} })) }) });
    author = 'dev';
    const r = await a.act('o/r#5', { kind: 'loop', confirm: true });
    expect(r.request).toMatchObject({ kind: 'loop', repoClass: 'other', command: expect.stringContaining('Run rounds on PR 5 of o/r') });
    expect(r.request!.command).toContain('REACTOR-LOOP: clean | dirty | escalated');
  });
  // @req FR:reactor/actions/loop.autopilot
  it('records the chain on the request of Loop then Autopilot, and a double click keeps one request', async () => {
    const { a, dispatcher, writer } = make();
    author = 'dev';
    await a.act('o/r#5', { kind: 'loop-autopilot', confirm: true });
    await a.act('o/r#5', { kind: 'loop-autopilot', confirm: true });
    expect(dispatcher.list()).toHaveLength(1);
    expect(dispatcher.list()[0]).toMatchObject({ kind: 'loop', then: 'autopilot' });
    expect(writer.setLabel).not.toHaveBeenCalled();
  });
  it('blocks Loop and Loop then Autopilot on the PR of someone else, with no write', async () => {
    const { a, dispatcher } = make();
    author = 'other';
    for (const kind of ['loop', 'loop-autopilot']) await expect(a.act('o/r#5', { kind, confirm: true })).rejects.toMatchObject({ status: 409, message: 'Blocked: Loop is only for your own PRs. o / r 5 is by someone else.' });
    expect(dispatcher.list()).toEqual([]);
  });
  it('blocks Loop then Autopilot while Autopilot is on, and still allows Loop alone', async () => {
    const { a, dispatcher } = make({ writer: async () => stubWriter({ hasLabel: vi.fn(async () => true) }) });
    author = 'dev';
    await expect(a.act('o/r#5', { kind: 'loop-autopilot', confirm: true })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^Blocked: o \/ r 5 has Autopilot on already/) });
    expect(dispatcher.list()).toEqual([]);
    await expect(a.act('o/r#5', { kind: 'loop', confirm: true })).resolves.toBeTruthy();
  });
  // @req FR:reactor/actions/loop.cost.host
  it('asks once per session before the first Loop, and never when the setting turns the note off', async () => {
    const m = make();
    author = 'dev';
    await expect(m.a.act('o/r#5', { kind: 'loop' })).rejects.toMatchObject({ status: 409, message: 'Loop runs several rounds and uses more tokens. Start?', detail: { confirm: 'loop-cost' } });
    expect(m.dispatcher.list()).toEqual([]);
    await m.a.act('o/r#5', { kind: 'loop', confirm: true });
    await expect(m.a.act('o/r#6', { kind: 'loop' })).resolves.toBeTruthy();
    const off = make({ settings: () => ({ 'queue.loop.confirm': 'false' }) });
    await expect(off.a.act('o/r#5', { kind: 'loop' })).resolves.toBeTruthy();
  });
  // @req FR:reactor/actions/loop.cost.owner
  it('never starts a Loop for Tori by herself, and never from Auto-sweep, a brief, or a follow-up', async () => {
    const m = make();
    author = 'dev';
    await expect(m.a.act('o/r#5', { kind: 'loop', source: 'tori', confirm: true })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/^Blocked: Tori only proposes a Loop/) });
    expect(m.dispatcher.list()).toEqual([]);
    for (const origin of ['auto-sweep', 'brief', 'follow-up'] as const) expect(() => m.dispatcher.dispatch({ key: 'o/r#5', kind: 'loop', origin, repoClass: 'catalyst' })).toThrow(/Only you start a Loop/);
  });
});
