/**
 * The list cache: answers from the last good list, refreshes in the background, keeps the last good list on a failed read.
 */
import type { QueueList, QueueRow, ReadStep, RefreshResult } from '@xerilium/catalyst-queue/schema';
import type { CacheStat } from './driver/types';
import { noLog, type Log } from './log';

/** The rows that are new, gone, or changed between two lists. A row's estimate and its age never count as a change. */
function diff(before: QueueList | undefined, after: QueueList): { added: number; changed: number; removed: number } {
  const key = (r: QueueRow) => JSON.stringify({ ...r, minutes: 0 });
  const was = new Map((before?.rows ?? []).map((r) => [r.url, key(r)]));
  let added = 0, changed = 0;
  for (const r of after.rows) { const k = was.get(r.url); if (k === undefined) added++; else if (k !== key(r)) changed++; was.delete(r.url); }
  return { added: before ? added : 0, changed, removed: was.size };
}

export interface Store {
  /** The cached list; waits for the first read when there is none. */
  get(): Promise<QueueList>;
  /** Reads now and resolves with the new list; rejects when the read fails. */
  refresh(): Promise<QueueList>;
  /**
   * One manual refresh: reads unless the cap or a rate limit says not to, and answers what happened. Rejects when the read fails, with `resetAt` set when GitHub rate limited it.
   */
  refreshed(view?: string[], milestones?: string[]): Promise<RefreshResult>;
  /** Reads now, ignoring the refresh cap, and always calls the subscribers after: used when saved actions change. */
  rebuild(): Promise<void>;
  /** Puts a list the host built from one new read in place of the cached list, and tells the subscribers. The list keeps its age. */
  put(list: QueueList): void;
  /** Rebuilds the list from the last read and the saved actions, with no GitHub read; a full read when there is none yet. */
  relist(): Promise<void>;
  /** Tells the subscribers now, with no read: the policy changed, so the next answer differs. */
  changed(): void;
  /** Calls `fn` after a read that changed the list. */
  subscribe(fn: () => void): () => void;
  /** Calls `fn` with the error of a failed read, and with nothing after a read that worked. @req FR:reactor/queue-feed/fresh.error.watch */
  watchErrors?(fn: (e: Error | undefined) => void): () => void;
  /** The step of the read in flight, and whether only the owner's own repos are read. */
  status(): { step?: ReadStep; ownOnly?: boolean };
  /** Resolves when no read is in flight. */
  idle(): Promise<void>;
  /** The in-memory caches of the reader, with rough sizes when `sized`. @req FR:reactor/sweep-driver/memory */
  memory?(sized: boolean): CacheStat[];
  /** The PR facts of the last read, for the steps that need the threads. @req FR:reactor/sweep-driver/resolve.threads */
  facts?(): import('@xerilium/catalyst-queue/schema').QueueFacts[];
}

/**
 * @req FR:reactor/queue-feed/fresh.cache
 * @req FR:reactor/queue-feed/fresh.cache.stale
 * @req FR:reactor/queue-feed/fresh.cache.first
 * @req FR:reactor/queue-feed/fresh.cache.keep
 * @req FR:reactor/queue-feed/fresh.events
 * @req FR:reactor/queue-feed/fresh.cache.disk
 * @req FR:reactor/queue-feed/fresh.limit
 * @req FR:reactor/queue-feed/fresh.limit.hold
 * @req FR:reactor/queue-feed/fresh.limit.time
 * @req FR:reactor/queue-feed/fresh.@http.refresh.now
 * @req FR:reactor/queue-feed/fresh.@http.refresh.cap
 * @req FR:reactor/queue-feed/fresh.@http.refresh.cap.answer
 * @req FR:reactor/queue-feed/fresh.@http.refresh.result
 * @req FR:reactor/queue-feed/fresh.@http.refresh.limited
 * @req FR:reactor/queue-feed/fresh.@http.refresh.error
 * @req FR:reactor/queue-feed/fresh.log.events
 * @req FR:reactor/queue-feed/fresh.@http.status.step
 * @req FR:reactor/queue-feed/fresh.@http.status.own
 * @req FR:reactor/queue-feed/fresh.exclude
 * @req FR:reactor/queue-feed/fresh.exclude.saved
 * @req FR:reactor/queue-feed/fresh.exclude.save
 */
export function createStore({ relistFn, read, ttlMs, now, seed, save, refreshCapMs = 0, ownOnly = false, guard = (l) => l, log = noLog }: { /** The app log. */ log?: Log; /** A list rebuilt from the last read with the saved actions, or undefined when there is no read yet. */ relistFn?: () => QueueList | undefined; /** Applied to every list the store answers, so a list built under an older policy never shows an excluded PR. */ guard?: (list: QueueList) => QueueList; read: (onStep?: (s: ReadStep) => void) => Promise<QueueList>; /** True when no policy file was found, so only the owner's own repos are read. A function is asked at each answer. */ ownOnly?: boolean | (() => boolean); ttlMs: number; now: () => number; /** A list from an earlier run: shown at once, then refreshed. */ seed?: QueueList; /** Called with each good list. */ save?: (list: QueueList) => void; /** The least time between manual refresh reads; a refresh sooner answers from the last list. */ refreshCapMs?: number }): Store {
  let last: { list: QueueList; at: number } | undefined = seed ? { list: seed, at: Number.NEGATIVE_INFINITY } : undefined;
  let inflight: Promise<QueueList> | undefined;
  /** The last list as text, less its age and hold, so the next read compares with no second serialization. @req NFR:reactor/queue-feed/perf.compare */
  const sig = (l: QueueList): string => JSON.stringify({ ...l, at: '', limitedUntil: '' });
  let memo: { list: QueueList; text: string } | undefined;
  /** The text of a list, kept for the list the store holds, so a list put in place is serialized once, only when compared. */
  const textOf = (l: QueueList): string => (memo?.list === l ? memo.text : (memo = { list: l, text: sig(l) }).text);
  /** When the last read began. */
  let readAt = Number.NEGATIVE_INFINITY;
  /** When the last read failed for a reason other than a rate limit; background reads wait one ttl after it. */
  let failedAt = Number.NEGATIVE_INFINITY;
  // A saved list that carries a reset time in the future keeps the hold across a restart.
  const savedUntil = seed?.limitedUntil ? Date.parse(seed.limitedUntil) : NaN;
  let limit: { until: number; message: string } | undefined = savedUntil > now() ? { until: savedUntil, message: 'GitHub rate limit reached.' } : undefined;
  /** The failure of the last read, so a refresh inside the cap repeats it instead of hiding it. */
  let lastError: Error | undefined;
  let step: ReadStep | undefined;
  const subs = new Set<() => void>();
  const errSubs = new Set<(e: Error | undefined) => void>();
  const limited = () => (limit && now() < limit.until ? limit : undefined);
  /** The cached list, with the reset time while a rate limit holds. */
  // A saved list keeps the reset time it was saved with; once that time passed, the list says no limit.
  // Rows from a saved list are marked as cached until one read of this session confirms them. @req FR:reactor/queue-feed/fresh.cache.marked
  let confirmed = !seed;
  const view = (l: QueueList): QueueList => { const k = limited(); const { limitedUntil: _old, cached: _c, ...g } = guard(l); const out = k ? { ...g, limitedUntil: new Date(k.until).toISOString() } : g; return confirmed ? out : { ...out, cached: true }; };

  const run = (): Promise<QueueList> => (inflight ??= (async () => {
    // Never read before the reset time.
    const k = limited();
    if (k) { if (last) return view(last.list); throw Object.assign(new Error(k.message), { resetAt: new Date(k.until) }); }
    readAt = now();
    try {
      const list = await read((s) => { step = s; });
      const wasLimited = !!limit;
      confirmed = true;
      limit = undefined;
      lastError = undefined;
      for (const fn of errSubs) fn(undefined);
      failedAt = Number.NEGATIVE_INFINITY;
      const changed = !last || textOf(last.list) !== textOf(list) || wasLimited;
      last = { list, at: now() };
      try { save?.(list); } catch { /* a failed save never hides a good list */ }
      if (changed) for (const fn of subs) fn();
      return view(list);
    } catch (e) {
      const reset = (e as { resetAt?: unknown }).resetAt;
      if (reset instanceof Date) {
        limit = { until: reset.getTime(), message: e instanceof Error ? e.message : 'GitHub rate limit reached.' };
        failedAt = now();
        lastError = undefined;
        // Which limit hit, so the log says whether a quota or a burst limit held the read. @req FR:reactor/github-connection/limit.which
        const which = (e as { info?: { kind?: string; resource?: string; remaining?: number } }).info;
        log.write('rate-limit', { until: reset.toISOString(), kept: !!last, ...(which?.kind ? { kind: which.kind } : {}), ...(which?.resource ? { resource: which.resource } : {}), ...(which?.remaining !== undefined ? { remaining: which.remaining } : {}) });
        for (const fn of subs) fn();
        if (last) { try { save?.(view(last.list)); } catch { /* the hold stays in memory */ } return view(last.list); }
      }
      failedAt = now();
      lastError = e instanceof Error ? e : new Error(String(e));
      for (const fn of errSubs) fn(lastError);
      throw e;
    }
  })().finally(() => { inflight = undefined; step = undefined; }));

  return {
    watchErrors(fn) { errSubs.add(fn); return () => { errSubs.delete(fn); }; },
    async get() {
      if (!last) return run();
      if (now() - last.at > ttlMs && now() - failedAt > ttlMs) run().catch(() => undefined);
      return view(last.list);
    },
    async refreshed() {
      const t = now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const none = { added: 0, changed: 0, removed: 0 };
      if (last && !inflight && t - readAt < refreshCapMs) {
        const k = limited();
        if (lastError && !k) { log.write('refresh', { outcome: 'capped-error', ageMs: t - readAt, error: lastError.message }); throw lastError; }
        const r: RefreshResult = k ? { state: 'limited', readAt: last.list.at, limitedUntil: iso(k.until), ...none } : { state: 'capped', readAt: iso(readAt), ageMs: t - readAt, ...none };
        log.write('refresh', { outcome: r.state, ageMs: t - readAt });
        return r;
      }
      const before = last?.list;
      let list: QueueList;
      try { list = await run(); } catch (e) { log.write('refresh', { outcome: 'failed', error: e instanceof Error ? e.message : String(e) }); throw e; }
      const k = limited();
      if (k) { log.write('refresh', { outcome: 'limited', until: iso(k.until) }); return { state: 'limited', readAt: list.at, limitedUntil: iso(k.until), ...none }; }
      const d = diff(before, list);
      const state = d.added + d.changed + d.removed > 0 ? 'updated' : 'current';
      log.write('refresh', { outcome: state, ...d });
      return { state, readAt: iso(readAt), ...d };
    },
    refresh() {
      if (last && !inflight && now() - readAt < refreshCapMs) return Promise.resolve(view(last.list));
      return run();
    },
    async rebuild() {
      // A read in flight may have begun before the change, so wait for it, then read again.
      await inflight?.catch(() => undefined);
      try { await run(); } catch { /* the page still re-reads the actions and the last good list */ }
      for (const fn of subs) fn();
    },
    put(list) {
      last = { list, at: last?.at ?? now() };
      try { save?.(list); } catch { /* a failed save never hides a good list */ }
      for (const fn of subs) fn();
    },
    async relist() {
      await inflight?.catch(() => undefined);
      const next = relistFn?.();
      if (!next) return this.rebuild();
      this.put(next);
    },
    changed() { for (const fn of subs) fn(); },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    status() { const own = typeof ownOnly === 'function' ? ownOnly() : ownOnly; return { ...(step ? { step } : {}), ...(own ? { ownOnly: true } : {}) }; },
    async idle() { await inflight?.catch(() => undefined); },
  };
}
