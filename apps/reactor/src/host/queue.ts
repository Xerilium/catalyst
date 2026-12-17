/**
 * The queue reader the host runs: the PR library with the owner's own GitHub sign-in. The token stays in this process.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { applyExclusions } from '@xerilium/catalyst-queue/exclude';
import { loadPolicy, readQueue } from '@xerilium/catalyst-queue/read';
import type { Action, QueueList, ReadStep, SavedActions } from '@xerilium/catalyst-queue/schema';
import { actionsFile, createActions, type Actions } from './actions';
import { ACTION_WORD } from '@xerilium/catalyst-queue/strings';
import { plainError } from './plain';
import { readSessions, sessionsFile, withSessions } from './sessions';
import { createStore, type Store } from './store';

/**
 * The policy file: `REACTOR_QUEUE_CONFIG`, else the first `.xe/config/reactor.json` from the app's own folder up to the root.
 * @req FR:reactor/queue-feed/fresh.config
 * @req FR:reactor/queue-feed/fresh.config.walk
 * @req FR:reactor/queue-feed/fresh.config.path
 * @req FR:reactor/queue-feed/fresh.config.user
 */
export function policyFile(env: NodeJS.ProcessEnv, appDir: string, home: string = homedir()): string | undefined {
  if (env.REACTOR_QUEUE_CONFIG) return env.REACTOR_QUEUE_CONFIG;
  for (let dir = resolve(appDir); ; dir = dirname(dir)) {
    const f = join(dir, '.xe', 'config', 'reactor.json');
    if (existsSync(f)) return f;
    if (dirname(dir) === dir) break;
  }
  const user = join(home, '.catalyst', 'reactor.json');
  return existsSync(user) ? user : undefined;
}

/** The reader with the saved actions as its fourth argument. TODO: drop this cast when packages/queue types it. */

/**
 * The reader: GitHub through the PR library, on the owner's own sign-in.
 * @req FR:reactor/github-connection/auth.token.private
 * @req FR:reactor/github-connection/auth.token
 */
export function queueReader(appDir: string, env: NodeJS.ProcessEnv = process.env, saved?: () => SavedActions): (onStep?: (s: ReadStep) => void) => Promise<QueueList> {
  // One ETag store for the life of the host, so each refresh asks GitHub only what changed.
  const io = { etags: new Map(), fetch: (url: string, init: Parameters<typeof fetch>[1]) => fetch(url, init) as never, env, now: () => new Date(), readFile: (p: string) => readFileSync(p, 'utf8') };
  return async (onStep) => {
    const file = policyFile(env, appDir);
    try { return withSessions((await readQueue(io, loadPolicy(file, io), onStep, saved?.())).list, readSessions(sessionsFile(env)), env.REACTOR_CHECKOUTS || policyList(appDir, env, 'queue.checkouts')[0] || join(homedir(), 'dev')); } catch (e) { throw plainError(e, file); }
  };
}

const str = (v: unknown): boolean => typeof v === 'string';
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const ACTIONS = Object.keys(ACTION_WORD) as Action[];
const isRow = (r: unknown): boolean => { const o = r as Record<string, unknown> | null; return !!o && typeof o === 'object' && str(o.url) && str(o.repo) && num(o.number) && str(o.title) && ACTIONS.includes(o.action as Action) && str(o.reason) && num(o.minutes) && str(o.collection); };

/** A parsed value that has every field of a queue list. */
export function isQueueList(x: unknown): x is QueueList {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  return o.v === 1 && str(o.at) && str(o.user) && Array.isArray(o.rows) && o.rows.every(isRow)
    && (o.pendingLive === undefined || (Array.isArray(o.pendingLive) && o.pendingLive.every(str))) && num(o.stalled) && num(o.hidden)
    && (o.unread === undefined || num(o.unread)) && (o.limitedUntil === undefined || str(o.limitedUntil));
}

/** The saved list file: `REACTOR_CACHE_FILE`, else `~/.catalyst/cache/queue.json`. */
export function cacheFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.REACTOR_CACHE_FILE || join(homedir(), '.catalyst', 'cache', 'queue.json');
}

/** Removes the temp files that a crashed save left; the temp file of a live process stays. */
function sweepTemp(f: string): void {
  const dir = dirname(f);
  const prefix = `${basename(f)}.`;
  try {
    for (const name of readdirSync(dir)) {
      const pid = name.startsWith(prefix) && name.endsWith('.tmp') ? Number(name.slice(prefix.length, -4)) : NaN;
      if (!Number.isInteger(pid) || pid === process.pid) continue;
      let alive = true;
      try { process.kill(pid, 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM'; }
      if (!alive) rmSync(join(dir, name), { force: true });
    }
  } catch { /* no folder yet */ }
}

/**
 * Store options that load the last saved list and save each good one. The list holds no token.
 * @req FR:reactor/queue-feed/fresh.cache.disk
 * @req FR:reactor/queue-feed/fresh.cache.disk.start
 * @req FR:reactor/queue-feed/fresh.cache.disk.token
 * @req FR:reactor/queue-feed/fresh.cache.disk.shape
 * @req FR:reactor/queue-feed/fresh.cache.disk.atomic
 * @req FR:reactor/queue-feed/fresh.cache.disk.atomic.clean
 */
export function diskCache(env: NodeJS.ProcessEnv = process.env): { seed?: QueueList; save(list: QueueList): void } {
  const f = cacheFile(env);
  sweepTemp(f);
  let seed: QueueList | undefined;
  try { const x: unknown = JSON.parse(readFileSync(f, 'utf8')); if (isQueueList(x)) seed = x; } catch { /* none yet */ }
  return {
    ...(seed ? { seed } : {}),
    save(list) {
      mkdirSync(dirname(f), { recursive: true });
      // Write beside the file, then rename: a crash leaves the old file or the new one, never a part.
      const tmp = `${f}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
        renameSync(tmp, f);
      } catch (e) { rmSync(tmp, { force: true }); throw e; }
    },
  };
}

/** One policy value as a list: the file holds comma-separated text. */
function policyList(appDir: string, env: NodeJS.ProcessEnv, name: string): string[] {
  const f = policyFile(env, appDir);
  try {
    const v = f ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>)[name] : undefined;
    return typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : [];
  } catch { return []; }
}

/**
 * The saved actions a host serves: the file, the `queue.focus` repos, and the checkouts folder.
 * @req FR:reactor/actions/set.store
 * @req FR:reactor/actions/run.checkout
 */
export function hostActions(appDir: string, env: NodeJS.ProcessEnv = process.env): Actions {
  return createActions({
    file: actionsFile(env),
    focus: () => policyList(appDir, env, 'queue.focus'),
    releaseRepos: () => policyList(appDir, env, 'queue.release-repos'),
    checkouts: () => env.REACTOR_CHECKOUTS || policyList(appDir, env, 'queue.checkouts')[0] || join(homedir(), 'dev'),
  });
}

/**
 * The guard of a host store: each list it answers passes the policy file as it is now. A file that cannot be read keeps the list as it is.
 * @req FR:reactor/queue-feed/fresh.exclude.saved
 */
export function exclusionGuard(appDir: string, env: NodeJS.ProcessEnv = process.env): (list: QueueList) => QueueList {
  return (list) => {
    try { return applyExclusions(list, loadPolicy(policyFile(env, appDir), { readFile: (p) => readFileSync(p, 'utf8') })); } catch { return list; }
  };
}

/** The store a host runs: the reader and the saved list wired together. */
export function hostStore(appDir: string, env: NodeJS.ProcessEnv = process.env, actions?: Actions): Store {
  return createStore({ read: queueReader(appDir, env, actions && (() => actions.get())), ...diskCache(env), guard: exclusionGuard(appDir, env), ttlMs: 60_000, now: Date.now, refreshCapMs: 10_000, ownOnly: !policyFile(env, appDir) });
}
