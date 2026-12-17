/**
 * The list cache: answers from the last good list, refreshes in the background, keeps the last good list on a failed read.
 */
import type { QueueList, ReadStep } from '@xerilium/catalyst-queue/schema';

export interface Store {
  /** The cached list; waits for the first read when there is none. */
  get(): Promise<QueueList>;
  /** Reads now and resolves with the new list; rejects when the read fails. */
  refresh(): Promise<QueueList>;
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
  /** The step of the read in flight, and whether only the owner's own repos are read. */
  status(): { step?: ReadStep; ownOnly?: boolean };
  /** Resolves when no read is in flight. */
  idle(): Promise<void>;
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
 * @req FR:reactor/queue-feed/fresh.@http.status.step
 * @req FR:reactor/queue-feed/fresh.@http.status.own
 * @req FR:reactor/queue-feed/fresh.exclude
 * @req FR:reactor/queue-feed/fresh.exclude.saved
 * @req FR:reactor/queue-feed/fresh.exclude.save
 */
export function createStore({ relistFn, read, ttlMs, now, seed, save, refreshCapMs = 0, ownOnly = false, guard = (l) => l }: { /** A list rebuilt from the last read with the saved actions, or undefined when there is no read yet. */ relistFn?: () => QueueList | undefined; /** Applied to every list the store answers, so a list built under an older policy never shows an excluded PR. */ guard?: (list: QueueList) => QueueList; read: (onStep?: (s: ReadStep) => void) => Promise<QueueList>; /** True when no policy file was found, so only the owner's own repos are read. */ ownOnly?: boolean; ttlMs: number; now: () => number; /** A list from an earlier run: shown at once, then refreshed. */ seed?: QueueList; /** Called with each good list. */ save?: (list: QueueList) => void; /** The least time between manual refresh reads; a refresh sooner answers from the last list. */ refreshCapMs?: number }): Store {
  let last: { list: QueueList; at: number } | undefined = seed ? { list: seed, at: Number.NEGATIVE_INFINITY } : undefined;
  let inflight: Promise<QueueList> | undefined;
  /** When the last read began. */
  let readAt = Number.NEGATIVE_INFINITY;
  /** When the last read failed for a reason other than a rate limit; background reads wait one ttl after it. */
  let failedAt = Number.NEGATIVE_INFINITY;
  // A saved list that carries a reset time in the future keeps the hold across a restart.
  const savedUntil = seed?.limitedUntil ? Date.parse(seed.limitedUntil) : NaN;
  let limit: { until: number; message: string } | undefined = savedUntil > now() ? { until: savedUntil, message: 'Rate limited.' } : undefined;
  let step: ReadStep | undefined;
  const subs = new Set<() => void>();
  const limited = () => (limit && now() < limit.until ? limit : undefined);
  /** The cached list, with the reset time while a rate limit holds. */
  const view = (l: QueueList): QueueList => { const k = limited(); const g = guard(l); return k ? { ...g, limitedUntil: new Date(k.until).toISOString() } : g; };

  const run = (): Promise<QueueList> => (inflight ??= (async () => {
    // Never read before the reset time.
    const k = limited();
    if (k) { if (last) return view(last.list); throw new Error(k.message); }
    readAt = now();
    try {
      const list = await read((s) => { step = s; });
      const wasLimited = !!limit;
      limit = undefined;
      failedAt = Number.NEGATIVE_INFINITY;
      const changed = !last || JSON.stringify({ ...last.list, at: '', limitedUntil: '' }) !== JSON.stringify({ ...list, at: '', limitedUntil: '' }) || wasLimited;
      last = { list, at: now() };
      try { save?.(list); } catch { /* a failed save never hides a good list */ }
      if (changed) for (const fn of subs) fn();
      return view(list);
    } catch (e) {
      const reset = (e as { resetAt?: unknown }).resetAt;
      if (reset instanceof Date) {
        limit = { until: reset.getTime(), message: e instanceof Error ? e.message : 'Rate limited.' };
        failedAt = now();
        for (const fn of subs) fn();
        if (last) { try { save?.(view(last.list)); } catch { /* the hold stays in memory */ } return view(last.list); }
      }
      failedAt = now();
      throw e;
    }
  })().finally(() => { inflight = undefined; step = undefined; }));

  return {
    async get() {
      if (!last) return run();
      if (now() - last.at > ttlMs && now() - failedAt > ttlMs) run().catch(() => undefined);
      return view(last.list);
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
    status() { return { ...(step ? { step } : {}), ...(ownOnly ? { ownOnly } : {}) }; },
    async idle() { await inflight?.catch(() => undefined); },
  };
}
