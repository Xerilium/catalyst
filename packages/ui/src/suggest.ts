/** Ways out of an empty view: the filter sets that do show PRs. */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { LATEST, NONE, countOf, counted, repoName, type Sel } from './board';
import { S } from './strings';

export type Dim = 'repos' | 'milestones' | 'needs';
export interface Suggestion { key: string; label: string; count: number; repos: string[]; milestones: string[]; needs: boolean }
type Pick = { repos: string[]; milestones: string[]; needs: boolean };

const MAX = 5;

/** The collection name when the repos are exactly its repos, else up to two names, else a count. */
const reposLabel = (rows: QueueRow[], repos: string[]): string => {
  const c = rows.find((r) => r.repo === repos[0])?.collection;
  const all = new Set(rows.filter((r) => c && r.collection === c).map((r) => r.repo));
  if (c && all.size > 1 && all.size === repos.length && repos.every((r) => all.has(r))) return c;
  return repos.length <= 2 ? repos.map(repoName).join(', ') : `${repos.length} repos`;
};

/**
 * At most five filter sets with PRs in them. The filter added last comes first, since it is the one the owner reached for.
 * @req FR:reactor/board-page/open.none.suggest
 */
export function suggestFilters(rows: QueueRow[], s: Sel, needs: boolean, last: Dim = 'milestones'): Suggestion[] {
  const on: Pick = { repos: s.repos, milestones: s.milestones, needs };
  const active = (['milestones', 'repos', 'needs'] as Dim[]).filter((d) => (d === 'needs' ? needs : on[d].length > 0));
  if (active.length < 2) return [];
  const dims = [...active].sort((a, b) => Number(b === last) - Number(a === last));
  const none: Pick = { repos: [], milestones: [], needs: false };
  const only = (d: Dim): Pick => ({ ...none, [d]: on[d] });
  const without = (d: Dim): Pick => ({ ...on, [d]: none[d] });
  const singles = (d: Dim): Pick[] => (d !== 'needs' && on[d].length > 1 ? on[d].map((v) => ({ ...none, [d]: [v] })) : []);
  const picks = [only(dims[0]!), ...(dims.length > 2 ? [without(dims[0]!)] : []), ...dims.slice(1).map(only), ...dims.flatMap(singles)];
  const seen = new Set<string>();
  return picks.flatMap((p) => {
    const key = JSON.stringify([p.repos, p.milestones, p.needs]);
    if (seen.has(key)) return [];
    seen.add(key);
    const count = countOf(counted(rows, { ...s, ...p, hidePinned: true }));
    if (!count) return [];
    const label = [p.needs ? S.needsMe : '', p.repos.length ? reposLabel(rows, p.repos) : '', p.milestones.map((m) => (m === LATEST ? S.latest : m === NONE ? S.noMilestone : m)).join(', ')].filter(Boolean).join(' · ');
    return [{ key, label, count, ...p }];
  }).slice(0, MAX);
}
