/**
 * The queue reader the host runs: the PR library with the owner's own GitHub sign-in. The token stays in this process.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
 * @req FR:reactor/queue/trust.auth.private
 * @req FR:reactor/queue/trust.auth
 * @req FR:reactor/app/arch.adapter
 */
export function queueReader(env: NodeJS.ProcessEnv = process.env): () => Promise<QueueList> {
  // One ETag store for the life of the host, so each refresh asks GitHub only what changed.
  const io = { etags: new Map(), fetch: (url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init) as never, env, now: () => new Date(), readFile: (p: string) => readFileSync(p, 'utf8') };
  return async () => (await readQueue(io, loadPolicy(policyFile(env), io))).list;
}

/** The saved list file: `REACTOR_CACHE_FILE`, else `~/.catalyst/cache/queue.json`. */
export function cacheFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_CACHE_FILE || join(homedir(), '.catalyst', 'cache', 'queue.json');
}

/**
 * Store options that load the last saved list and save each good one. The list holds no token.
 * @req FR:reactor/app/fresh.cache.disk
 * @req FR:reactor/app/fresh.cache.disk.start
 * @req FR:reactor/app/fresh.cache.disk.token
 */
export function diskCache(env: NodeJS.ProcessEnv = process.env): { seed?: QueueList; save(list: QueueList): void } {
  const f = cacheFile(env);
  let seed: QueueList | undefined;
  try { const x = JSON.parse(readFileSync(f, 'utf8')) as QueueList; if (x.v === 1 && Array.isArray(x.rows)) seed = x; } catch { /* none yet */ }
  return { ...(seed ? { seed } : {}), save(list) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(list), { mode: 0o600 }); } };
}

/** The store a host runs: the reader and the saved list wired together. */
export function hostStore(env: NodeJS.ProcessEnv = process.env): Store {
  return createStore({ read: queueReader(env), ...diskCache(env), ttlMs: 60_000, now: Date.now });
}
