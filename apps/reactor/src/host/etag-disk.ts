/**
 * The GitHub answers of a read, kept as files in the cache folder and read on demand, so they do not sit in memory.
 * Only a small index stays in memory: the ETag and the size of each answer.
 * The index of the answers is kept in a file too, so the ETags survive a restart and the first read after it is conditional.
 * @req FR:reactor/sweep-driver/memory.disk
 * @req FR:reactor/github-connection/poll.start.etags
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { pendingText, writeTextLazy } from './atomic';
import { join } from 'node:path';
import type { EtagCache } from '@xerilium/catalyst-queue/github';
import { ETAG_SAVE_MS } from './limits';

type Entry = { etag: string; json: unknown; bytes?: number };

/** An answer store with a `flush` that writes the index now. */
export type DiskEtags = EtagCache & { flush(): void };

/** A map of answers whose bodies live in `dir`; the index of an earlier run is read back, and files the index does not name are removed. */
export function diskEtags(dir: string, now: () => number = Date.now): DiskEtags {
  const map = new Map<string, Entry>();
  const indexFile = join(dir, 'index.idx');
  try {
    mkdirSync(dir, { recursive: true });
    const named = new Set<string>();
    try {
      const idx = JSON.parse(readFileSync(indexFile, "utf8")) as { v?: number; entries?: Record<string, { etag?: unknown; bytes?: unknown; f?: unknown }> };
      if (idx.v === 1) for (const [k, e] of Object.entries(idx.entries ?? {})) if (typeof e?.etag === 'string' && typeof e.f === 'string') { map.set(k, { etag: e.etag, json: undefined, ...(typeof e.bytes === 'number' ? { bytes: e.bytes } : {}) }); named.add(e.f); }
    } catch { /* no index yet */ }
    for (const f of readdirSync(dir)) if (f.endsWith('.json') && !named.has(f)) rmSync(join(dir, f), { force: true });
  } catch { /* with no folder, a miss only costs one full read */ }
  const file = (key: string) => join(dir, `${createHash('sha1').update(key).digest('hex')}.json`);
  let lastWrite = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer); timer = undefined; lastWrite = now();
    try { writeTextLazy(indexFile, JSON.stringify({ v: 1, entries: Object.fromEntries([...map].map(([k, e]) => [k, { etag: e.etag, ...(e.bytes !== undefined ? { bytes: e.bytes } : {}), f: `${createHash('sha1').update(k).digest('hex')}.json` }])) })); } catch { /* the next change saves again */ }
  };
  // The index is written at most once every 2 seconds.
  const changed = () => { if (now() - lastWrite >= ETAG_SAVE_MS) flush(); else if (!timer) { timer = setTimeout(flush, ETAG_SAVE_MS); timer.unref?.(); } };
  const cache: DiskEtags = {
    flush,
    get size() { return map.size; },
    get: (key) => {
      const meta = map.get(key);
      if (!meta) return undefined;
      try { return { ...meta, json: JSON.parse(pendingText(file(key)) ?? readFileSync(file(key), "utf8")) }; } catch { map.delete(key); return undefined; }
    },
    set(key, entry) {
      try { writeTextLazy(file(key), JSON.stringify(entry.json ?? null)); } catch { map.delete(key); return cache; }
      map.set(key, { etag: entry.etag, json: undefined, ...(entry.bytes !== undefined ? { bytes: entry.bytes } : {}) });
      changed();
      return cache;
    },
    delete(key) { const had = map.delete(key); if (had) { rmSync(file(key), { force: true }); changed(); } return had; },
    clear() { for (const k of [...map.keys()]) cache.delete(k); },
    has: (key) => map.has(key),
    keys: () => map.keys(),
    values: () => map.values(),
    entries: () => map.entries(),
    forEach: (fn) => map.forEach((v, k) => fn(v, k, cache)),
    [Symbol.iterator]: () => map[Symbol.iterator](),
    [Symbol.toStringTag]: 'DiskEtags',
  };
  return cache;
}
