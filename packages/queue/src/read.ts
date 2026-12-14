/**
 * Read the queue from GitHub: token, policy, facts, then the gate. One call for every host.
 */
import { Config } from './genesis';
import { GitHub, getToken, readFactsLight, type EtagCache, type Fetch } from './github';
import { buildQueue } from './queue';
import { inScope } from './board';
import { policyFromConfig } from './policy';
import { parseReports, parseTags } from './reports';
import type { QueueList, ReadStep, SavedActions } from './schema';
import type { PrPolicy } from './policy';


export interface ReadEnv { fetch: Fetch; env: NodeJS.ProcessEnv; now(): Date; readFile(p: string): string; etags?: EtagCache; /** The least time between search requests; defaults to 2.1 s. */ searchGapMs?: number }

/** Policy from an optional JSON file of flat `queue.*` keys over the defaults. */
export function loadPolicy(file: string | undefined, io: Pick<ReadEnv, 'readFile'>): PrPolicy {
  Config.load([file ? (JSON.parse(io.readFile(file)) as Record<string, string>) : {}]);
  return policyFromConfig();
}

/** Read the queue from GitHub: token, policy, facts, then the gate. One call for every host. */
export async function readQueue(io: ReadEnv, policy: PrPolicy, onStep: (s: ReadStep) => void = () => undefined, saved?: SavedActions): Promise<{ list: QueueList; policy: PrPolicy }> {
  onStep({ step: 'signin' });
  const gh = new GitHub(await getToken(io.env), io.fetch, undefined, io.etags, io.searchGapMs);
  const user = policy.user || (await gh.login());
  const reports = policy.reportsFile ? parseReports(JSON.parse(io.readFile(policy.reportsFile))) : undefined;
  let tags: Map<string, string> | undefined;
  // A missing or bad tags file only costs the tags: the fallback is Decide.
  try { tags = policy.tagsFile ? parseTags(JSON.parse(io.readFile(policy.tagsFile))) : undefined; } catch { tags = undefined; }
  const ctx = { policy, user, now: io.now(), agentPrs: new Set<string>(), reports, tags };
  const tracked = [...(reports?.keys() ?? [])];
  const facts = await readFactsLight(gh, user, policy.owners, (f) => inScope(f, ctx), onStep, { focus: policy.focus, milestones: policy.focusMilestones, tracked, exclude: policy.excludeRepos });
  return { list: buildQueue(facts, ctx, saved), policy };
}
