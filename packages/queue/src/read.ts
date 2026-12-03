/**
 * Read the queue from GitHub: token, policy, facts, then the gate. One call for every host.
 */
import { Config } from './genesis';
import { GitHub, getToken, readFactsLight, type EtagCache, type Fetch } from './github';
import { buildQueue, reviewedAtHead } from './queue';
import { policyFromConfig } from './policy';
import { parseReports } from './reports';
import type { QueueList } from './schema';
import type { PrPolicy } from './policy';


export interface ReadEnv { fetch: Fetch; env: NodeJS.ProcessEnv; now(): Date; readFile(p: string): string; etags?: EtagCache }

/** Policy from an optional JSON file of flat `queue.*` keys over the defaults. */
export function loadPolicy(file: string | undefined, io: Pick<ReadEnv, 'readFile'>): PrPolicy {
  Config.load([file ? (JSON.parse(io.readFile(file)) as Record<string, string>) : {}]);
  return policyFromConfig();
}

/** Read the queue from GitHub: token, policy, facts, then the gate. One call for every host. */
export async function readQueue(io: ReadEnv, policy: PrPolicy): Promise<{ list: QueueList; policy: PrPolicy }> {
  const gh = new GitHub(await getToken(io.env), io.fetch, undefined, io.etags);
  const user = policy.user || (await gh.login());
  const reports = policy.reportsFile ? parseReports(JSON.parse(io.readFile(policy.reportsFile))) : undefined;
  const ctx = { policy, user, now: io.now(), agentPrs: new Set<string>(), reports };
  const facts = await readFactsLight(gh, user, policy.owners, (f) => reviewedAtHead(f, ctx));
  return { list: buildQueue(facts, ctx), policy };
}
