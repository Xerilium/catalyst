/**
 * The event streams and the key queue of the page.
 * A browser keeps at most 6 connections to one host. Each open event stream holds one of them until it closes, so a stream for each
 * subscriber leaves no connection for the other requests, such as the keys of the terminal panel, which then wait for ever.
 * One stream per address serves all its subscribers here.
 */

/** The part of `EventSource` the hub uses. */
export interface StreamLike {
  addEventListener(type: string, fn: (e: { data: string }) => void): void;
  close(): void;
}

/** What the hub keeps of an event type for a later subscriber: each event (`all`), or the last one (`last`). */
export type Keep = 'all' | 'last';

interface Hub { es: StreamLike; subs: Set<(type: string, data: string) => void>; kept: { type: string; data: string }[]; size: number }

/** The most text the hub keeps of the `all` events of one stream, as for the screen of a terminal. */
const KEEP_CHARS = 100_000;

/**
 * Opens one stream per address, shared by all its subscribers, and closes it after the last one leaves.
 * A later subscriber first gets what the hub kept, so it misses no output that came before it.
 * @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
 */
export function createStreams(open: (url: string) => StreamLike) {
  const hubs = new Map<string, Hub>();
  return function listen(url: string, types: string[], fn: (type: string, data: string) => void, keep: Record<string, Keep> = {}): () => void {
    let h = hubs.get(url);
    if (!h) {
      const hub: Hub = { es: open(url), subs: new Set(), kept: [], size: 0 };
      for (const type of types) {
        hub.es.addEventListener(type, (ev) => {
          const e = { data: ev?.data ?? '' };
          const k = keep[type];
          if (k === 'last') hub.kept = [...hub.kept.filter((x) => x.type !== type), { type, data: e.data }];
          else if (k === 'all') {
            hub.kept.push({ type, data: e.data });
            hub.size += e.data.length;
            while (hub.size > KEEP_CHARS && hub.kept.length > 1) { const i = hub.kept.findIndex((x) => keep[x.type] === 'all'); if (i < 0) break; hub.size -= hub.kept[i]!.data.length; hub.kept.splice(i, 1); }
          }
          for (const s of [...hub.subs]) s(type, e.data);
        });
      }
      hubs.set(url, hub);
      h = hub;
    } else {
      // The output first, then the last state, so the state a subscriber ends on is the newest.
      const all = h.kept.filter((x) => keep[x.type] === 'all');
      for (const x of [...all, ...h.kept.filter((x) => !all.includes(x))]) fn(x.type, x.data);
    }
    const hub = h;
    hub.subs.add(fn);
    return () => {
      hub.subs.delete(fn);
      if (!hub.subs.size && hubs.get(url) === hub) { hub.es.close(); hubs.delete(url); }
    };
  };
}

/**
 * Sends keys one request at a time, in order, and joins the keys typed while a request goes into the next one,
 * so fast typing never runs out of connections and no key arrives out of order.
 * @req FR:reactor/sweep-driver/cloud.setup.terminal.keys
 */
export function createKeyQueue(send: (repo: string, data: string) => Promise<unknown>) {
  const queues = new Map<string, { buf: string; busy: boolean }>();
  return async function key(repo: string, data: string): Promise<void> {
    let q = queues.get(repo);
    if (!q) { q = { buf: '', busy: false }; queues.set(repo, q); }
    q.buf += data;
    if (q.busy) return;
    q.busy = true;
    try {
      while (q.buf) { const d = q.buf; q.buf = ''; await send(repo, d).catch(() => undefined); }
    } finally { q.busy = false; }
  };
}
