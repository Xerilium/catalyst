/**
 * Board logic with no React: grouping, filters, chips, and counts.
 */
import { GROUP_ORDER, type GroupId, type QueueRow } from '@xerilium/catalyst-queue/schema';

/** The selection of the `Latest` chip and of rows with no milestone. */
export const LATEST = 'latest';
export const NONE = 'none';

export interface Sel { repos: string[]; milestones: string[]; search: string }
export interface RepoChip { repo: string; count: number }
export interface Container { name: string; chips: RepoChip[] }
export interface MilestoneChip { key: string; repo: string; name: string; emoji?: string; dueOn?: string; count: number }

/** `owner/repo#n`, the key of a saved action. @req FR:reactor/actions/$pr-action */
export const rowKey = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;

/** The milestone key of a row: `repo|name`, or `none`. */
export const msKey = (r: QueueRow): string => (r.detail?.milestone ? `${r.repo}|${r.detail.milestone.name}` : NONE);

/**
 * One section per non-empty group, in group order.
 * @req FR:reactor/board-page/open.groups
 */
export function groupRows(rows: QueueRow[]): { id: GroupId; rows: QueueRow[] }[] {
  return GROUP_ORDER.map((id) => ({ id, rows: rows.filter((r) => (r.group ?? 'fit') === id) })).filter((g) => g.rows.length > 0);
}

const DEFAULT_OPEN: readonly GroupId[] = ['approval', 'decision', 'review', 'live'];

/**
 * A group is open when the owner opened it, else by default; a selected milestone opens all without saving.
 * @req FR:reactor/board-page/keep.defaults
 * @req FR:reactor/board-page/keep.owner
 * @req FR:reactor/board-page/filter.milestone.expand
 */
export const isOpen = (open: Record<string, boolean>, id: GroupId, expanded: boolean): boolean => expanded || (open[id] ?? DEFAULT_OPEN.includes(id));

const hasRepo = (s: Sel, r: QueueRow) => s.repos.length === 0 || s.repos.includes(r.repo);
const hasMs = (s: Sel, r: QueueRow) => s.milestones.length === 0 || s.milestones.some((m) => (m === LATEST ? !!r.detail?.latest : m === msKey(r)));
const hasText = (s: Sel, r: QueueRow) => {
  const q = s.search.trim().toLowerCase().replace(/^#/, '');
  return !q || String(r.number).includes(q) || r.title.toLowerCase().includes(q) || r.repo.toLowerCase().includes(q);
};

/**
 * Rows that pass the repo, milestone, and search filters; `skip` leaves one filter out.
 * @req FR:reactor/board-page/filter.search
 * @req FR:reactor/board-page/filter.combine
 * @req FR:reactor/board-page/filter.milestone.multi
 * @req FR:reactor/board-page/filter.milestone.latest
 */
export function visible(rows: QueueRow[], s: Sel, skip?: 'repos' | 'milestones'): QueueRow[] {
  return rows.filter((r) => (skip === 'repos' || hasRepo(s, r)) && (skip === 'milestones' || hasMs(s, r)) && hasText(s, r));
}

const tally = (rows: QueueRow[], by: (r: QueueRow) => string) => rows.reduce((m, r) => m.set(by(r), (m.get(by(r)) ?? 0) + 1), new Map<string, number>());

/**
 * Repo chips in their project containers. Order uses the unfiltered counts; shown counts use the other filters.
 * @req FR:reactor/board-page/filter.repo
 * @req FR:reactor/board-page/filter.repo.group
 * @req FR:reactor/board-page/filter.repo.sort
 * @req FR:reactor/board-page/filter.counts
 * @req FR:reactor/board-page/filter.counts.order
 * @req FR:reactor/board-page/filter.counts.zero
 */
export function repoChips(rows: QueueRow[], s: Sel): Container[] {
  const all = tally(rows, (r) => r.repo);
  const shown = tally(visible(rows, s, 'repos'), (r) => r.repo);
  const project = new Map(rows.map((r) => [r.repo, r.project] as const));
  const names = [...new Set(project.values())];
  const total = (n: string) => [...all].reduce((t, [repo, c]) => t + (project.get(repo) === n ? c : 0), 0);
  return names.sort((a, b) => total(b) - total(a) || a.localeCompare(b)).map((name) => ({
    name,
    chips: [...all].filter(([repo]) => project.get(repo) === name).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([repo]) => ({ repo, count: shown.get(repo) ?? 0 })),
  }));
}

/**
 * Every milestone, earliest due date first, undated by count, `None` last, with counts under the repo and search filters.
 * @req FR:reactor/board-page/filter.milestone
 * @req FR:reactor/board-page/filter.milestone.sort
 * @req FR:reactor/board-page/filter.counts
 */
export function milestoneChips(rows: QueueRow[], s: Sel): MilestoneChip[] {
  const all = tally(rows, msKey);
  const shown = tally(visible(rows, s, 'milestones'), msKey);
  const byKey = new Map(rows.map((r) => [msKey(r), r] as const));
  return [...all.keys()].map((key) => {
    const r = byKey.get(key)!;
    return { key, repo: r.repo, name: r.detail?.milestone?.name ?? '', emoji: r.detail?.emoji, dueOn: r.detail?.milestone?.dueOn, count: shown.get(key) ?? 0, total: all.get(key) ?? 0 };
  }).sort((a, b) => {
    if (a.key === NONE || b.key === NONE) return a.key === NONE ? 1 : -1;
    if (a.dueOn && b.dueOn) return Date.parse(a.dueOn) - Date.parse(b.dueOn);
    if (a.dueOn || b.dueOn) return a.dueOn ? -1 : 1;
    return b.total - a.total || a.key.localeCompare(b.key);
  }).map(({ total: _t, ...m }) => m);
}

/** Rows marked `latest` under the repo and search filters. @req FR:reactor/board-page/filter.milestone.latest */
export const latestCount = (rows: QueueRow[], s: Sel): number => visible(rows, s, 'milestones').filter((r) => r.detail?.latest).length;
