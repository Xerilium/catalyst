/**
 * The GitHub answers of a read, kept as files in the cache folder and read on demand, so they do not sit in memory.
 * Only a small index stays in memory: the ETag and the size of each answer.
 * @req FR:reactor/sweep-driver/memory.disk
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EtagCache } from '@xerilium/catalyst-queue/github';

type Entry = { etag: string; json: unknown; bytes?: number };

/** A map of answers whose bodies live in `dir`; the answers of an earlier run are removed at start. */
export function diskEtags(dir: string): EtagCache {
  try { mkdirSync(dir, { recursive: true }); for (const f of readdirSync(dir)) if (f.endsWith('.json')) rmSync(join(dir, f), { force: true }); } catch { /* with no folder, a miss only costs one full read */ }
  const file = (key: string) => join(dir, `${createHash('sha1').update(key).digest('hex')}.json`);
  const map = new Map<string, Entry>();
  const cache: EtagCache = {
    get size() { return map.size; },
    get: (key) => {
      const meta = map.get(key);
      if (!meta) return undefined;
      try { return { ...meta, json: JSON.parse(readFileSync(file(key), 'utf8')) }; } catch { map.delete(key); return undefined; }
    },
    set(key, entry) {
      try { writeFileSync(file(key), JSON.stringify(entry.json ?? null), { mode: 0o600 }); } catch { map.delete(key); return cache; }
      map.set(key, { etag: entry.etag, json: undefined, ...(entry.bytes !== undefined ? { bytes: entry.bytes } : {}) });
      return cache;
    },
    delete(key) { const had = map.delete(key); if (had) rmSync(file(key), { force: true }); return had; },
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
