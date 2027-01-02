import { describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { createStore } from '../src/host/store';

const list = (n: number): QueueList => ({ v: 1, at: '2026-12-03T00:00:00Z', user: 'u', rows: Array.from({ length: n }, (_, i) => ({ url: `u${i}`, repo: 'o/r', number: i, title: 't', action: 'approve', reason: 'r', minutes: 3, collection: 'o' })), pendingLive: [], stalled: 0, hidden: 0 });
const clock = () => { let t = 0; return { now: () => t, tick: (ms: number) => { t += ms; } }; };

describe('store status', () => {
  // @req FR:reactor/queue-feed/fresh.@http.status.step
  it('gives the step of the read in flight and none when no read runs', async () => {
    let finish: () => void = () => undefined;
    const s = createStore({ read: async (step) => { step?.({ step: 'signin' }); step?.({ step: 'read', n: 2, of: 9 }); await new Promise<void>((r) => { finish = r; }); return list(1); }, ttlMs: 100, now: () => 0 });
    expect(s.status()).toEqual({});
    const p = s.get();
    await Promise.resolve();
    expect(s.status()).toEqual({ step: { step: 'read', n: 2, of: 9 } });
    finish(); await p; await s.idle();
    expect(s.status()).toEqual({});
  });
  // @req FR:reactor/queue-feed/fresh.@http.status.own
  it('sets ownOnly when the host says no policy file was found', () => {
    expect(createStore({ read: async () => list(1), ttlMs: 100, now: () => 0, ownOnly: true }).status()).toEqual({ ownOnly: true });
  });
});

describe('store', () => {
  /**
   * @req FR:reactor/queue-feed/fresh.limit
   * @req FR:reactor/queue-feed/fresh.limit.hold
   * @req FR:reactor/queue-feed/fresh.limit.time
   */
  it('on a rate limit keeps the last list with the reset time and does not read again before it', async () => {
    const c = clock();
    let reads = 0;
    const reset = new Date(10_000);
    const s = createStore({ read: async () => { reads++; if (reads > 1) throw Object.assign(new Error('GitHub rate limit reached. Retry at 14:05.'), { resetAt: reset }); return list(1); }, ttlMs: 100, now: c.now });
    await s.get(); c.tick(200);
    const fired = vi.fn(); s.subscribe(fired);
    expect((await s.refresh()).limitedUntil).toBe(reset.toISOString());
    expect(fired).toHaveBeenCalled();
    expect((await s.get()).limitedUntil).toBe(reset.toISOString());
    await s.refresh(); c.tick(200); await s.get(); await s.idle();
    expect(reads).toBe(2);
    c.tick(20_000);
    await s.refresh().catch(() => undefined);
    expect(reads).toBe(3);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.now
  it('reads on a manual refresh whatever the age, unless a rate limit holds', async () => {
    const read = vi.fn(async () => list(1));
    const s = createStore({ read, ttlMs: 1_000_000, now: clock().now });
    await s.get(); await s.refresh(); await s.refresh();
    expect(read).toHaveBeenCalledTimes(3);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.cap
  // @req FR:reactor/queue-feed/fresh.@http.refresh.cap.answer
  it('reads on a manual refresh at most once per cap, answering from the last list inside it', async () => {
    const c = clock();
    let n = 0;
    const read = vi.fn(async () => list(++n));
    const s = createStore({ read, ttlMs: 1_000_000, now: c.now, refreshCapMs: 10_000 });
    await s.get();
    c.tick(9_999);
    expect((await s.refresh()).rows).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    c.tick(1);
    expect((await s.refresh()).rows).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('fails the first read with the reset message when there is no list', async () => {
    const s = createStore({ read: async () => { throw Object.assign(new Error('GitHub rate limit reached. Retry at 14:05.'), { resetAt: new Date(60_000) }); }, ttlMs: 100, now: () => 0 });
    await expect(s.get()).rejects.toThrow('Retry at 14:05.');
    await expect(s.get()).rejects.toThrow('Retry at 14:05.');
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk
  it('shows a saved list at once, refreshes behind it, and saves the new one', async () => {
    let release!: (l: QueueList) => void;
    const saved: QueueList[] = [];
    const s = createStore({ read: () => new Promise((ok) => { release = ok; }), ttlMs: 1000, now: clock().now, seed: list(2), save: (l) => saved.push(l) });
    expect((await s.get()).rows).toHaveLength(2);
    release(list(3)); await s.idle();
    expect(saved).toHaveLength(1);
    expect((await s.get()).rows).toHaveLength(3);
  });
  // @req FR:reactor/queue-feed/fresh.cache.marked
  it('marks the rows of a saved list as cached until a read confirms them, and keeps the mark when the read fails', async () => {
    let release!: (l: QueueList) => void;
    let fail = true;
    const c = clock();
    const s = createStore({ read: () => (fail ? Promise.reject(new Error('Could not reach GitHub.')) : new Promise((ok) => { release = ok; })), ttlMs: 10, now: c.now, seed: list(2) });
    expect((await s.get()).cached).toBe(true);
    await s.idle();
    c.tick(50);
    expect((await s.get()).cached).toBe(true);
    await s.idle();
    fail = false;
    c.tick(5000);
    await s.get();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release(list(3));
    await s.idle();
    const after = await s.get();
    expect(after.rows).toHaveLength(3);
    expect(after.cached).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/fresh.cache.first
  it('waits for the first read', async () => {
    const read = vi.fn(async () => list(1));
    const s = createStore({ read, ttlMs: 1000, now: clock().now });
    expect((await s.get()).rows).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('rejects when the first read fails', async () => {
    const s = createStore({ read: async () => { throw new Error('No GitHub token.'); }, ttlMs: 1000, now: clock().now });
    await expect(s.get()).rejects.toThrow('No GitHub token.');
  });
  // @req FR:reactor/queue-feed/fresh.cache
  it('answers from the cache within the interval, with no second read', async () => {
    const c = clock();
    const read = vi.fn(async () => list(1));
    const s = createStore({ read, ttlMs: 1000, now: c.now });
    await s.get(); c.tick(500); await s.get();
    expect(read).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/queue-feed/fresh.cache.stale
  it('answers stale at once and refreshes in the background past the interval', async () => {
    const c = clock();
    let n = 0;
    const read = vi.fn(async () => list(++n));
    const s = createStore({ read, ttlMs: 1000, now: c.now });
    await s.get(); c.tick(2000);
    expect((await s.get()).rows).toHaveLength(1);
    await s.idle();
    expect(read).toHaveBeenCalledTimes(2);
    expect((await s.get()).rows).toHaveLength(2);
  });
  // @req FR:reactor/queue-feed/fresh.cache.keep
  it('keeps the last good list when a refresh fails', async () => {
    const c = clock();
    let fail = false;
    const s = createStore({ read: async () => { if (fail) throw new Error('boom'); return list(3); }, ttlMs: 10, now: c.now });
    await s.get(); fail = true; c.tick(100);
    await s.get(); await s.idle();
    expect((await s.get()).rows).toHaveLength(3);
  });
  // @req FR:reactor/queue-feed/fresh.cache.keep
  it('waits one interval after a failed read before reading again in the background', async () => {
    const c = clock();
    const read = vi.fn(async () => { if (read.mock.calls.length > 1) throw new Error('boom'); return list(3); });
    const s = createStore({ read, ttlMs: 10, now: c.now });
    await s.get(); c.tick(100);
    await s.get(); await s.idle(); await s.get(); await s.idle();
    expect(read).toHaveBeenCalledTimes(2);
    c.tick(11); await s.get(); await s.idle();
    expect(read).toHaveBeenCalledTimes(3);
  });
  // @req FR:reactor/queue-feed/fresh.limit
  it('tells subscribers when a rate limit clears on an unchanged list', async () => {
    const c = clock();
    let n = 0;
    const read = async () => { if (n++ === 1) throw Object.assign(new Error('limit'), { resetAt: new Date(50) }); return list(1); };
    const s = createStore({ read, ttlMs: 10, now: c.now });
    await s.get();
    await s.refresh();
    expect((await s.get()).limitedUntil).toBeDefined();
    const seen = vi.fn(); s.subscribe(seen);
    c.tick(60); await s.refresh();
    expect(seen).toHaveBeenCalledTimes(1);
    expect((await s.get()).limitedUntil).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/fresh.limit.hold
  it('keeps a saved rate limit hold across a restart', async () => {
    const c = clock();
    const read = vi.fn(async () => list(2));
    const seed = { ...list(1), limitedUntil: new Date(1000).toISOString() };
    const s = createStore({ read, ttlMs: 10, now: c.now, seed });
    expect((await s.get()).limitedUntil).toBeDefined();
    await s.idle();
    expect(read).not.toHaveBeenCalled();
  });
  // @req FR:reactor/queue-feed/fresh.limit.hold
  it('drops a saved rate limit hold that ended before the restart', async () => {
    const c = clock();
    c.tick(5000);
    let done: (l: ReturnType<typeof list>) => void = () => undefined;
    const read = vi.fn(() => new Promise<ReturnType<typeof list>>((ok) => { done = ok; }));
    const seed = { ...list(1), limitedUntil: new Date(1000).toISOString() };
    const s = createStore({ read, ttlMs: 10, now: c.now, seed });
    expect((await s.get()).limitedUntil).toBeUndefined();
    done(list(1));
  });
  it('shares one read between concurrent callers', async () => {
    const read = vi.fn(async () => list(1));
    const s = createStore({ read, ttlMs: 1000, now: clock().now });
    await Promise.all([s.get(), s.get(), s.get()]);
    expect(read).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/queue-feed/fresh.events
  it('notifies subscribers only when the list changes', async () => {
    const lists = [list(1), list(1), list(2)];
    const s = createStore({ read: async () => lists.shift()!, ttlMs: 1000, now: clock().now });
    const fn = vi.fn();
    s.subscribe(fn);
    await s.refresh(); await s.refresh(); await s.refresh();
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('unsubscribes', async () => {
    const s = createStore({ read: async () => list(1), ttlMs: 1000, now: clock().now });
    const fn = vi.fn();
    s.subscribe(fn)();
    await s.refresh();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('store exclusion', () => {
  const row = (repo: string, i: number) => ({ url: `https://github.com/${repo}/pull/${i}`, repo, number: i, title: 't', action: 'approve' as const, reason: 'r', minutes: 3, collection: 'o' });
  const mixed = (): QueueList => ({ ...list(0), rows: [row('o/keep', 1), row('o/gone', 2)] });
  const guard = (l: QueueList): QueueList => ({ ...l, rows: l.rows.filter((r) => r.repo !== 'o/gone') });
  /**
   * @req FR:reactor/queue-feed/fresh.exclude
   * @req FR:reactor/queue-feed/fresh.exclude.saved
   */
  it('filters a saved list, a fresh list, a refreshed list, and a list held for a rate limit', async () => {
    const c = clock();
    let reads = 0;
    const s = createStore({ read: async () => { reads++; if (reads > 2) throw Object.assign(new Error('limit'), { resetAt: new Date(50_000) }); return mixed(); }, ttlMs: 100, now: c.now, seed: mixed(), guard });
    expect((await s.get()).rows.map((r) => r.repo)).toEqual(['o/keep']);
    c.tick(500);
    await s.refresh();
    expect((await s.get()).rows.map((r) => r.repo)).toEqual(['o/keep']);
    expect((await s.refresh()).rows.map((r) => r.repo)).toEqual(['o/keep']);
    expect((await s.refresh()).rows.map((r) => r.repo)).toEqual(['o/keep']);
  });
  // @req FR:reactor/queue-feed/fresh.exclude.save
  it('applies a changed guard at once and sends a change event, with no read', async () => {
    let on = false;
    const read = vi.fn(async () => mixed());
    const s = createStore({ read, ttlMs: 1_000_000, now: () => 0, guard: (l) => (on ? guard(l) : l) });
    expect((await s.get()).rows).toHaveLength(2);
    const fired = vi.fn(); s.subscribe(fired);
    on = true; s.changed();
    expect(fired).toHaveBeenCalledTimes(1);
    expect((await s.get()).rows).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('store refreshed', () => {
  const row = (n: number, title = 't') => ({ url: `u${n}`, repo: 'o/r', number: n, title, action: 'approve' as const, reason: 'r', minutes: 3, collection: 'o' });
  const at = (rows: ReturnType<typeof row>[]): QueueList => ({ ...list(0), rows });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.result
  it('says updated with the new, changed, and gone rows, and current when nothing changed', async () => {
    const c = clock();
    const reads = [at([row(1), row(2)]), at([row(2, 'renamed'), row(3)]), at([row(2, 'renamed'), row(3)])];
    let i = 0;
    const s = createStore({ read: async () => reads[i++]!, ttlMs: 1_000_000, now: c.now, refreshCapMs: 10 });
    await s.get(); c.tick(20);
    expect(await s.refreshed()).toMatchObject({ state: 'updated', added: 1, changed: 1, removed: 1 });
    c.tick(20);
    expect(await s.refreshed()).toMatchObject({ state: 'current', added: 0, changed: 0, removed: 0 });
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.cap.answer
  it('answers capped with the age of the last read inside the cap, and does not read', async () => {
    const c = clock();
    const read = vi.fn(async () => list(1));
    const s = createStore({ read, ttlMs: 1_000_000, now: c.now, refreshCapMs: 10_000 });
    await s.get(); c.tick(4_000);
    expect(await s.refreshed()).toMatchObject({ state: 'capped', ageMs: 4_000 });
    expect(read).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.limited
  it('answers limited with the reset time when a rate limit holds, and does not read', async () => {
    const c = clock();
    let n = 0;
    const reset = new Date(60_000);
    const read = vi.fn(async () => { if (++n > 1) throw Object.assign(new Error('GitHub rate limit reached.'), { resetAt: reset }); return list(1); });
    const s = createStore({ read, ttlMs: 1_000_000, now: c.now, refreshCapMs: 10 });
    await s.get(); c.tick(20);
    expect(await s.refreshed()).toMatchObject({ state: 'limited', limitedUntil: reset.toISOString() });
    c.tick(20);
    expect(await s.refreshed()).toMatchObject({ state: 'limited', limitedUntil: reset.toISOString() });
    expect(read).toHaveBeenCalledTimes(2);
  });
  // @req FR:reactor/queue-feed/fresh.@http.refresh.error
  it('rejects a failed read, repeats it inside the cap, and carries the reset time when no list exists', async () => {
    const c = clock();
    let n = 0;
    const s = createStore({ read: async () => { if (++n > 1) throw new Error('GitHub rejected your sign-in.'); return list(1); }, ttlMs: 1_000_000, now: c.now, refreshCapMs: 10_000 });
    await s.get(); c.tick(20_000);
    await expect(s.refreshed()).rejects.toThrow('rejected your sign-in');
    c.tick(2_000);
    await expect(s.refreshed()).rejects.toThrow('rejected your sign-in');
    expect(n).toBe(2);
    const reset = new Date(50_000);
    const bare = createStore({ read: async () => { throw Object.assign(new Error('limit'), { resetAt: reset }); }, ttlMs: 100, now: c.now });
    await expect(bare.refreshed()).rejects.toMatchObject({ resetAt: reset });
    await expect(bare.refreshed()).rejects.toMatchObject({ resetAt: reset });
  });
  // @req FR:reactor/queue-feed/fresh.log.events
  // @req FR:reactor/queue-feed/fresh.log.swap
  it('logs each refresh request through any object with the Log shape, including one the cap answered', async () => {
    const c = clock();
    const log = { write: vi.fn(), path: '', reveal: () => undefined, open: () => undefined };
    const s = createStore({ read: async () => list(1), ttlMs: 1_000_000, now: c.now, refreshCapMs: 10_000, log });
    await s.get(); c.tick(5);
    await s.refreshed();
    expect(log.write).toHaveBeenCalledWith('refresh', expect.objectContaining({ outcome: 'capped' }));
  });
});

describe('own repos only', () => {
  // @req FR:reactor/queue-feed/fresh.@http.status.own
  it('asks again at each answer, so a policy file made later clears the flag', () => {
    let none = true;
    const s = createStore({ read: async () => { throw new Error('unused'); }, ttlMs: 1000, now: () => 0, ownOnly: () => none });
    expect(s.status()).toEqual({ ownOnly: true });
    none = false;
    expect(s.status()).toEqual({});
  });
});

describe('store read errors', () => {
  // @req FR:reactor/queue-feed/fresh.error.watch
  it('tells the watchers about a failed read and then about a good one, with the plain message', async () => {
    let fail = true;
    const c = clock();
    const s = createStore({ read: async () => { if (fail) throw new Error('GitHub rejected your sign-in. Run `gh auth login` and try again.'); return list(1); }, ttlMs: 100, now: c.now });
    const seen: (string | undefined)[] = [];
    s.watchErrors!((e) => seen.push(e?.message));
    await expect(s.get()).rejects.toThrow('rejected');
    fail = false;
    c.tick(500);
    await s.refresh();
    expect(seen).toEqual(['GitHub rejected your sign-in. Run `gh auth login` and try again.', undefined]);
  });
});
