/**
 * The queue reader the host runs: the PR library with the owner's own GitHub sign-in. The token stays in this process.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadPolicy, readQueue } from '@xerilium/catalyst-queue/read';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { createStore, type Store } from './store';

/** The policy file: `REACTOR_QUEUE_CONFIG`, else `~/.catalyst/queue.json` when it exists. */
export function policyFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.REACTOR_QUEUE_CONFIG) return env.REACTOR_QUEUE_CONFIG;
  const f = join(homedir(), '.catalyst', 'queue.json');
  return existsSync(f) ? f : undefined;
}

/**
 * The reader: GitHub through the PR library, on the owner's own sign-in.
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/github-connection/auth.token
 */
export function queueReader(env: NodeJS.ProcessEnv = process.env): () => Promise<QueueList> {
  // One ETag store for the life of the host, so each refresh asks GitHub only what changed.
  const io = { etags: new Map(), fetch: (url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init) as never, env, now: () => new Date(), readFile: (p: string) => readFileSync(p, 'utf8') };
  return async () => (await readQueue(io, loadPolicy(policyFile(env), io))).list;
}

const str = (v: unknown): boolean => typeof v === 'string';
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const isRow = (r: unknown): boolean => { const o = r as Record<string, unknown> | null; return !!o && typeof o === 'object' && str(o.url) && str(o.repo) && num(o.number) && str(o.title) && str(o.action) && str(o.reason) && num(o.minutes) && str(o.project); };

/** A parsed value that has every field of a queue list. */
export function isQueueList(x: unknown): x is QueueList {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  return o.v === 1 && str(o.at) && str(o.user) && Array.isArray(o.rows) && o.rows.every(isRow)
    && Array.isArray(o.pendingLive) && o.pendingLive.every(str) && num(o.stalled) && num(o.hidden)
    && (o.unread === undefined || num(o.unread)) && (o.limitedUntil === undefined || str(o.limitedUntil));
}

/** The saved list file: `REACTOR_CACHE_FILE`, else `~/.catalyst/cache/queue.json`. */
export function cacheFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_CACHE_FILE || join(homedir(), '.catalyst', 'cache', 'queue.json');
}

/**
 * Store options that load the last saved list and save each good one. The list holds no token.
 * @req FR:reactor/queue-feed/fresh.cache.disk
 * @req FR:reactor/queue-feed/fresh.cache.disk.start
 * @req FR:reactor/queue-feed/fresh.cache.disk.token
 * @req FR:reactor/queue-feed/fresh.cache.disk.shape
 * @req FR:reactor/queue-feed/fresh.cache.disk.atomic
 */
export function diskCache(env: NodeJS.ProcessEnv = process.env): { seed?: QueueList; save(list: QueueList): void } {
  const f = cacheFile(env);
  let seed: QueueList | undefined;
  try { const x: unknown = JSON.parse(readFileSync(f, 'utf8')); if (isQueueList(x)) seed = x; } catch { /* none yet */ }
  return {
    ...(seed ? { seed } : {}),
    save(list) {
      mkdirSync(dirname(f), { recursive: true });
      // Write beside the file, then rename: a crash leaves the old file or the new one, never a part.
      const tmp = `${f}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
      renameSync(tmp, f);
    },
  };
}

/** The store a host runs: the reader and the saved list wired together. */
export function hostStore(env: NodeJS.ProcessEnv = process.env): Store {
  return createStore({ read: queueReader(env), ...diskCache(env), ttlMs: 60_000, now: Date.now });
}
