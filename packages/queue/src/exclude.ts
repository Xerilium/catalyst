/**
 * The one exclusion rule: which PRs the policy keeps off the board. Fresh reads, saved lists, and counts all go through it.
 */
import { globMatch, type PrPolicy } from './policy';
import type { QueueList } from './schema';

/**
 * Whether the policy excludes a repo; `*` in an entry matches any run of characters.
 * @req FR:reactor/queue/mine.excluded
 * @req FR:reactor/queue/mine.excluded.wildcard
 */
export const repoExcluded = (repo: string, excludeRepos: string[]): boolean => excludeRepos.some((e) => globMatch(e.trim(), repo));

/**
 * Whether the policy excludes a PR: its repo, or its own `owner/repo#n` or url in `queue.exclude`.
 * @req FR:reactor/queue/mine.excluded
 * @req FR:reactor/queue/mine.scope.exclude
 */
export function prExcluded(pr: { repo: string; number: number; url: string }, p: Pick<PrPolicy, 'excludeRepos' | 'exclude'>): boolean {
  if (repoExcluded(pr.repo, p.excludeRepos)) return true;
  const keys = [`${pr.repo}#${pr.number}`.toLowerCase(), pr.url.toLowerCase()];
  return p.exclude.some((e) => keys.includes(e.trim().toLowerCase()));
}

/**
 * A built list with every excluded PR and repo removed, for a host that holds a list built under an older policy. Same list when nothing goes.
 * @req FR:reactor/queue/mine.excluded.apply
 * @req FR:reactor/queue/mine.excluded.apply.counts
 */
export function applyExclusions(list: QueueList, p: Pick<PrPolicy, 'excludeRepos' | 'exclude'>): QueueList {
  if (!p.excludeRepos.length && !p.exclude.length) return list;
  const repoOf = (url: string) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i.exec(url);
  const rows = list.rows.filter((r) => r.detail?.pinnedHidden || !prExcluded(r, p));
  const pendingLive = list.pendingLive?.filter((u) => { const m = repoOf(u); return !m || !prExcluded({ repo: m[1]!, number: Number(m[2]), url: u }, p); });
  const repos = list.repos?.filter((r) => !repoExcluded(r.repo, p.excludeRepos));
  const keep = (url: string) => { const m = repoOf(url); return !m || !prExcluded({ repo: m[1]!, number: Number(m[2]), url }, p); };
  const stalledPrs = list.stalledPrs?.filter(keep);
  const hiddenPrs = list.hiddenPrs?.filter((h) => keep(h.url));
  const same = rows.length === list.rows.length && pendingLive?.length === list.pendingLive?.length && repos?.length === list.repos?.length
    && stalledPrs?.length === list.stalledPrs?.length && hiddenPrs?.length === list.hiddenPrs?.length;
  if (same) return list;
  const { collections: _c, repos: _r, stalledPrs: _s, hiddenPrs: _h, ...rest } = list;
  const collections = (list.collections ?? []).filter((n) => rows.some((r) => r.collection === n));
  // A list with the PRs behind its counts gets exact counts; an older list keeps the counts it has.
  const stalled = stalledPrs ? stalledPrs.length : rows.some((r) => r.detail?.stalled) || list.rows.some((r) => r.detail?.stalled) ? rows.filter((r) => r.detail?.stalled).length : list.stalled;
  const hidden = hiddenPrs ? Math.max(0, list.hidden - ((list.hiddenPrs?.length ?? 0) - hiddenPrs.length)) : list.hidden;
  return { ...rest, rows, ...(pendingLive ? { pendingLive } : {}), stalled, hidden, ...(stalledPrs?.length ? { stalledPrs } : {}), ...(hiddenPrs?.length ? { hiddenPrs } : {}), ...(collections.length ? { collections } : {}), ...(repos?.length ? { repos } : {}) };
}
