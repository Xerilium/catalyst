/**
 * Read the queue from GitHub: token, policy, facts, then the gate. One call for every host.
 */
import { Config } from './genesis';
import { AutopilotCache, GitHub, LabelCache, RateLimitError, getToken, readFactsLight, type EtagCache, type Fetch, type ReadStats } from './github';
import { buildQueue } from './queue';
import { readFactsPolled, type Poller } from './poll';
import { collectionOf } from './rules';
import { inScope } from './board';
import { repoExcluded } from './exclude';
import { policyFromConfig } from './policy';
import { parseReports, parseTags } from './reports';
import type { PrReport, QueueFacts, QueueList, ReadStep, SavedActions } from './schema';
import type { RuleCtx } from './rules';
import type { PrPolicy } from './policy';


export interface ReadEnv { /** The keys (`owner/repo#n`) of PRs by others that the owner adopted. @req FR:reactor/queue/rows.adopted */ adopted?: () => string[]; /** The PRs the owner handed off, with the login of each. @req FR:reactor/queue/groups.assignee.mark */ handedOff?: () => { key: string; login: string }[]; /** The PRs a run of Reactor holds, and the runs on record. @req FR:reactor/queue/groups.wip.mine */ work?: () => Pick<RuleCtx, 'busy' | 'runs'>; /** The keys (`owner/repo#n`) of the PRs the owner pinned; each is read with the list. */ pinned?: () => string[]; /** Reports the host adds to the file of the agents, by PR page in lowercase. */ extraReports?: () => Map<string, PrReport>; fetch: Fetch; env: NodeJS.ProcessEnv; now(): Date; readFile(p: string): string; etags?: EtagCache; /** The least time between search requests; defaults to 2.1 s. */ searchGapMs?: number; /** Filled with the request counts of each read. */ stats?: ReadStats; /** Which repos have the Autopilot label; a host keeps one for its life. */ autopilot?: AutopilotCache; /** The flag labels of each repo; a host keeps one for its life. */ labels?: LabelCache; /** The per-repo read state a host keeps for its life; with none, every PR is read. */ poll?: Poller }

/** Policy from an optional JSON file of flat `queue.*` keys over the defaults. */
export function loadPolicy(file: string | undefined, io: Pick<ReadEnv, 'readFile'>): PrPolicy {
  Config.load([file ? (JSON.parse(io.readFile(file)) as Record<string, string>) : {}]);
  return policyFromConfig();
}

/**
 * The known repos with their collection, and whether the owner excluded each.
 * @req FR:reactor/queue/policy.repos
 */
export function repoList(p: PrPolicy): { repo: string; collection: string; excluded: boolean }[] {
  const seen = new Set<string>();
  return [...p.known, ...p.excludeRepos.filter((r) => !r.includes('*'))]
    .filter((r) => !seen.has(r.toLowerCase()) && !!seen.add(r.toLowerCase()))
    .map((repo) => ({ repo, collection: collectionOf(repo, p), excluded: repoExcluded(repo, p.excludeRepos) }));
}

/**
 * Up to 20 `owner/repo` names that match `q`, on the owner's sign-in. One GET; the token never leaves the library.
 * @req FR:reactor/queue-feed/edit.search.private
 */
export async function searchRepos(io: Pick<ReadEnv, 'fetch' | 'env'>, q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const gh = new GitHub(await getToken(io.env), io.fetch);
  return gh.searchRepos(q.trim());
}

/** What a read keeps, so one PR can be read again and the list rebuilt. @req FR:reactor/actions/refresh.one */
export interface ReadState { facts: QueueFacts[]; ctx: RuleCtx }

/**
 * Read the queue from GitHub: token, policy, facts, then the gate. One call for every host.
 * With a host poll state, only due repos are read, and only changed PRs in full.
 * @req FR:reactor/github-connection/poll.repo
 * @req FR:reactor/github-connection/poll.manual
 */
export async function readQueue(io: ReadEnv, policy: PrPolicy, onStep: (s: ReadStep) => void = () => undefined, saved?: SavedActions, opts: { /** A manual refresh: read every repo now. */ force?: boolean; /** The PRs in view: the refresh reads only their repos. */ view?: string[]; /** The milestones selected in that view. */ milestones?: string[] } = {}): Promise<{ list: QueueList; policy: PrPolicy; state: ReadState }> {
  onStep({ step: 'signin' });
  const gh = new GitHub(await getToken(io.env), io.fetch, undefined, io.etags, io.searchGapMs, io.stats, io.poll?.budget);
  const user = policy.user || (await gh.login());
  const filed = policy.reportsFile ? parseReports(JSON.parse(io.readFile(policy.reportsFile))) : undefined;
  // The decisions the host raised join the reports of the agents. @req FR:reactor/queue/overlay.pinned
  const extra = io.extraReports?.();
  const reports = extra?.size ? new Map([...(filed ?? []), ...[...extra].map(([k, v]) => [k, { ...(filed?.get(k) ?? {}), ...v }] as const)]) : filed;
  let tags: Map<string, string> | undefined;
  // A missing or bad tags file only costs the tags: the fallback is Decide.
  try { tags = policy.tagsFile ? parseTags(JSON.parse(io.readFile(policy.tagsFile))) : undefined; } catch { tags = undefined; }
  const pinKeys = io.pinned?.() ?? [];
  const adopted = io.adopted?.() ?? [];
  const handed = io.handedOff?.() ?? [];
  const ctx: RuleCtx = { policy, user, now: io.now(), agentPrs: new Set<string>(), ...(io.work?.() ?? {}), reports, tags, ...(handed.length ? { handedOff: new Map(handed.map((h) => [h.key.toLowerCase(), h.login])) } : {}), ...(adopted.length ? { adopted: new Set(adopted.map((k) => k.toLowerCase())) } : {}), ...(pinKeys.length ? { pinned: new Set(pinKeys.map((k) => k.toLowerCase())) } : {}) };
  const keep = (f: QueueFacts) => inScope(f, ctx);
  const scope = { exclude: policy.excludeRepos };
  const facts = io.poll
    ? await readFactsPolled(gh, io.poll, { user, owners: policy.owners, keep, onStep, scope, force: opts.force, ...(opts.view ? { view: opts.view } : {}), ...(opts.milestones ? { milestones: opts.milestones } : {}) })
    : await readFactsLight(gh, user, policy.owners, keep, onStep, scope);
  // The pinned PRs join the read: all of them on a manual refresh, else those the repo read did not return. @req FR:reactor/github-connection/read.pinned
  const pins = pinKeys;
  const states: Record<string, 'open' | 'merged' | 'closed'> = {};
  if (pins.length) {
    const have = new Set(facts.map((f) => `${f.repo}#${f.number}`.toLowerCase()));
    const ask = opts.force ? pins : pins.filter((k) => !have.has(k.toLowerCase()));
    try {
      for (const [k, v] of await gh.pinned(ask)) {
        states[k] = v.state;
        if (!v.facts) continue;
        const at = facts.findIndex((f) => f.url.toLowerCase() === v.facts!.url.toLowerCase());
        if (at >= 0) facts[at] = v.facts; else facts.push(v.facts);
        io.poll?.replace(v.facts.url.toLowerCase(), v.facts);
      }
    } catch (e) { if (e instanceof RateLimitError) throw e; /* no answer: the pins stay */ }
  }
  // One request for the label of every repo the read kept. @req FR:reactor/github-connection/read.autopilot
  const repos = facts.filter((f) => inScope(f, ctx)).map((f) => f.repo);
  // Both label reads ask GitHub at once. @req FR:reactor/github-connection/read.labels
  [ctx.noAutopilot, ctx.repoFlags] = await Promise.all([(io.autopilot ?? new AutopilotCache()).missing(gh, repos, policy.labels.autopilot), (io.labels ?? new LabelCache()).flags(gh, repos)]);
  const list = buildQueue(facts, ctx, saved);
  return { list: Object.keys(states).length ? { ...list, pinStates: states } : list, policy, state: { facts, ctx } };
}

/**
 * Reads one PR again and rebuilds the list from the facts of the last read with that PR swapped in.
 * A PR that is no longer open leaves the list.
 * @req FR:reactor/actions/refresh.one
 * @req FR:reactor/actions/refresh.one.closed
 */
export async function readOnePr(io: ReadEnv, state: ReadState, repo: string, number: number, saved?: SavedActions): Promise<{ list: QueueList; state: ReadState }> {
  const gh = new GitHub(await getToken(io.env), io.fetch, undefined, io.etags, io.searchGapMs, io.stats, io.poll?.budget);
  const url = `https://github.com/${repo}/pull/${number}`.toLowerCase();
  const rest = state.facts.filter((f) => f.url.toLowerCase() !== url);
  const light = await gh.pullLight(repo, number);
  let facts = rest;
  if (light) {
    // The detail and the full read do not wait for each other. @req FR:reactor/actions/intent.speed
    const [d, hydrated] = await Promise.all([gh.detail(light), gh.hydrate([light.nodeId])]);
    const full = hydrated.get(d.url.toLowerCase());
    // Keep the REST head and reviews, as the full read does.
    const f: QueueFacts = full ? { ...d, ...full, headOid: d.headOid, reviews: d.reviews, requested: d.requested, mergeable: d.mergeable } : d;
    f.checks = await gh.checks(f.repo, f.headOid).catch((e: unknown) => { if (e instanceof RateLimitError) throw e; return [{ name: 'CI read failed', state: 'pending' as const }]; });
    facts = [...rest, f];
  }
  // The per-repo read keeps these facts, so its next read does not read the PR again. @req FR:reactor/github-connection/poll.changed
  io.poll?.replace(url, facts.find((x) => x.url.toLowerCase() === url));
  const next: ReadState = { facts, ctx: { ...state.ctx, now: io.now() } };
  return { list: buildQueue(facts, next.ctx, saved), state: next };
}
