/**
 * The policy routes: read the owner's repo rules, save them to the policy file, and search GitHub for repos.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadPolicy, repoList, searchRepos } from '@xerilium/catalyst-queue/read';
import { agentValueProblem, isSettingKey, SETTING_KEYS } from '@xerilium/catalyst-queue/settings';
import { ActionError, renameRetry } from './actions';
import { plainError } from './plain';
import { policyFile } from './queue';
import { userPolicyFile } from './userdir';
import type { Store } from './store';

/**
 * The keys a save accepts: the one list that the Settings window also uses. `queue.ignore` is not in it, and a file keeps one it already has.
 * @req FR:reactor/queue-feed/edit.keys
 * @req FR:reactor/queue-feed/edit.keys.one
 * @req FR:reactor/queue-feed/edit.keys.ignore
 * @req FR:reactor/sweep-driver/preflight.check.legacy
 */
export const POLICY_KEYS = SETTING_KEYS;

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
export function createPolicy({ appDir, env, store, home = homedir(), fetch: fetchFn, changed }: { appDir: string; env: NodeJS.ProcessEnv; store: Store; home?: string; fetch?: Fetch; /** Called after a save with each setting it changed. @req FR:reactor/sweep-driver/config.history */ changed?: (c: { key: string; from: string; to: string }[]) => void }): PolicyApi {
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
      const bad = entries.find(([k, v]) => !isSettingKey(k) || typeof v !== 'string');
      if (bad) throw new ActionError(400, isSettingKey(bad[0]) ? `Cannot save ${bad[0]}. The value must be text.` : `Cannot save ${bad[0]}. Reactor has no setting with this name.`);
      const wrong = entries.map(([k, v]) => agentValueProblem(k, v as string)).find(Boolean);
      if (wrong) throw new ActionError(400, wrong);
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
      // Each setting the save changed goes to History. @req FR:reactor/sweep-driver/config.history
      const was = (k: string) => { const v = json[k] ?? json[LEGACY[k] ?? '']; return typeof v === 'string' ? v : ''; };
      const diff = entries.flatMap(([k, v]) => (was(k) === v ? [] : [{ key: k, from: was(k), to: v as string }]));
      if (diff.length) { try { changed?.(diff); } catch { /* History never fails a save */ } }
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
