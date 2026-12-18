/**
 * The policy routes: read the owner's repo rules, save them to the policy file, and search GitHub for repos.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadPolicy, repoList, searchRepos } from '@xerilium/catalyst-queue/read';
import { ActionError, renameRetry } from './actions';
import { plainError } from './plain';
import { policyFile } from './queue';
import { userPolicyFile } from './userdir';
import type { Store } from './store';

/**
 * The keys a save accepts. A key outside this list, `queue.ignore` included, is rejected, and a file keeps one it already has.
 * @req FR:reactor/queue-feed/edit.keys
 * @req FR:reactor/queue-feed/edit.keys.ignore
 * @req FR:reactor/sweep-driver/preflight.check.legacy
 */
export const POLICY_KEYS = ['queue.owners', 'queue.exclude-repos', 'queue.emoji', 'queue.names', 'queue.collections', 'queue.collection-icons', 'queue.first-repos', 'queue.repo-commands', 'queue.agent.maxWorkers',
  // The sweep driver. @req FR:reactor/sweep-driver/switch.config @req FR:reactor/sweep-driver/governor.config @req FR:reactor/sweep-driver/merge.allow
  'queue.agent.auto', 'queue.agent.maxSessions', 'queue.agent.maxServers', 'queue.agent.cpu', 'queue.agent.mem', 'queue.agent.timeoutMin', 'queue.agent.maxRetries', 'queue.agent.stopAfter', 'queue.agent.serverPattern', 'queue.agent.allow', 'queue.agent.deny', 'queue.agent.chief',
  // @req FR:reactor/sweep-driver/cloud.choose @req FR:reactor/sweep-driver/cloud.capacity @req FR:reactor/sweep-driver/cloud.track.timeout
  'queue.agent.runIn', 'queue.agent.runIn.repos', 'queue.agent.runIn.collections', 'queue.agent.cloudMax', 'queue.agent.cloudTimeoutMin',
  // @req FR:reactor/sweep-driver/governor.near
  'queue.driver.nearPercent'] as const;

/** The old key of each renamed key. */
const LEGACY: Record<string, string> = { 'queue.collections': 'queue.projects', 'queue.collection-icons': 'queue.project-icons' };

export interface PolicyView { file: string; values: Record<string, string>; repos: { repo: string; collection: string; excluded: boolean }[] }
export interface PolicyApi {
  get(): PolicyView;
  /** Saves the keys and answers the new view. Rejects with an `ActionError` of 400 on a bad key or value. */
  put(body: unknown): PolicyView;
  search(q: string): Promise<string[]>;
}

type Fetch = Parameters<typeof searchRepos>[0]['fetch'];

/**
 * @req FR:reactor/queue-feed/edit.@http
 * @req FR:reactor/queue-feed/edit.store
 * @req FR:reactor/queue-feed/edit.store.new
 * @req FR:reactor/queue-feed/edit.store.atomic
 * @req FR:reactor/queue-feed/edit.store.path
 * @req FR:reactor/queue-feed/edit.live
 * @req FR:reactor/queue-feed/edit.live.read
 * @req FR:reactor/queue-feed/edit.live.event
 * @req FR:reactor/queue-feed/fresh.exclude.save
 */
export function createPolicy({ appDir, env, store, home = homedir(), fetch: fetchFn }: { appDir: string; env: NodeJS.ProcessEnv; store: Store; home?: string; fetch?: Fetch }): PolicyApi {
  // The file of FR:fresh.config; a new one goes to the Catalyst folder of the user.
  const file = () => policyFile(env, appDir, home) ?? userPolicyFile(home);
  const readJson = (f: string): Record<string, unknown> => {
    if (!existsSync(f)) return {};
    const x: unknown = JSON.parse(readFileSync(f, 'utf8'));
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`The config file ${f} is not a JSON object.`);
    return x as Record<string, unknown>;
  };
  const view = (): PolicyView => {
    const f = file();
    try {
      const json = readJson(f);
      const values: Record<string, string> = {};
      for (const k of POLICY_KEYS) {
        // An old project key answers as the collection key until the new one is set. @req FR:reactor/queue-feed/edit.keys.legacy
        const text = json[k] ?? json[LEGACY[k] ?? ''];
        if (typeof text === 'string') values[k] = text;
      }
      return { file: f, values, repos: repoList(loadPolicy(existsSync(f) ? f : undefined, { readFile: (p) => readFileSync(p, 'utf8') })) };
    } catch (e) { throw plainError(e, f); }
  };
  return {
    get: view,
    put(body) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ActionError(400, 'The policy must be an object.');
      const entries = Object.entries(body as Record<string, unknown>);
      const bad = entries.find(([k, v]) => !(POLICY_KEYS as readonly string[]).includes(k) || typeof v !== 'string');
      if (bad) throw new ActionError(400, `Cannot save ${bad[0]}. Keys are ${POLICY_KEYS.join(', ')}, and every value is text.`);
      const f = file();
      let json: Record<string, unknown>;
      try { json = readJson(f); } catch (e) { throw plainError(e, f); }
      const next: Record<string, unknown> = { ...json, ...Object.fromEntries(entries) };
      // The old key moves to the new one, so no stale copy outlives a save. @req FR:reactor/queue-feed/edit.keys.legacy
      for (const [k] of entries) if (LEGACY[k] && LEGACY[k] in next) delete next[LEGACY[k]!];
      mkdirSync(dirname(f), { recursive: true });
      // Write beside the file, then rename: a crash leaves the old file or the new one, never a part.
      const tmp = `${f}.${process.pid}.tmp`;
      try { writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`); renameRetry(tmp, f); } catch (e) { rmSync(tmp, { force: true }); throw e; }
      // Every read loads the file again, so no policy is cached. Read now; rebuild sends the change event. The reply does not wait.
      store.changed();
      void store.rebuild();
      return view();
    },
    async search(q) {
      try { return await searchRepos({ fetch: fetchFn ?? ((url, init) => fetch(url, init) as never), env }, q); } catch (e) { throw plainError(e); }
    },
  };
}
