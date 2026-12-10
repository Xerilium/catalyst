/**
 * Board logic with no React: grouping, filters, chips, and counts.
 */
import { GROUP_ORDER, type GroupId, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { repoEmoji } from './emoji';

/** The selection of the `Latest` chip and of rows with no milestone. */
export const LATEST = 'latest';
export const NONE = 'none';

export interface Sel { repos: string[]; milestones: string[]; search: string }
export interface RepoChip { repo: string; emoji: string; count: number }
export interface Container { name: string; chips: RepoChip[] }
export interface MilestoneChip { key: string; name: string; /** Each repo that has the milestone, with its emoji. */ repos: { repo: string; emoji: string }[]; dueOn?: string; count: number }

/** `owner/repo#n`, the key of a saved action. @req FR:reactor/actions/$pr-action */
export const rowKey = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;

/** The milestone key of a row: its name, shared by every repo, or `none`. */
export const msKey = (r: QueueRow): string => r.detail?.milestone?.name ?? NONE;

/** The emoji a row carries for its repo, else a fixed one. @req FR:reactor/board-page/filter.repo.emoji */
export const emojiOf = (r: Pick<QueueRow, 'repo' | 'detail'>): string => r.detail?.emoji ?? repoEmoji(r.repo);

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
  return !q || String(r.number).includes(q) || [r.title, r.repo, r.detail?.feature ?? '', r.detail?.subject ?? ''].some((x) => x.toLowerCase().includes(q));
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
 * @req FR:reactor/board-page/filter.repo.order
 * @req FR:reactor/board-page/filter.repo.emoji
 * @req FR:reactor/board-page/filter.counts
 * @req FR:reactor/board-page/filter.counts.order
 * @req FR:reactor/board-page/filter.counts.zero
 */
export function repoChips(rows: QueueRow[], s: Sel, projects: string[] = []): Container[] {
  const all = tally(rows, (r) => r.repo);
  const shown = tally(visible(rows, s, 'repos'), (r) => r.repo);
  const project = new Map(rows.map((r) => [r.repo, r.project] as const));
  const names = [...new Set(project.values())];
  const emoji = new Map(rows.map((r) => [r.repo, emojiOf(r)] as const));
  const rank = (n: string) => { const i = projects.indexOf(n); return i < 0 ? projects.length : i; };
  const total = (n: string) => [...all].reduce((t, [repo, c]) => t + (project.get(repo) === n ? c : 0), 0);
  return names.sort((a, b) => rank(a) - rank(b) || total(b) - total(a) || a.localeCompare(b)).map((name) => ({
    name,
    chips: [...all].filter(([repo]) => project.get(repo) === name).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([repo]) => ({ repo, emoji: emoji.get(repo)!, count: shown.get(repo) ?? 0 })),
  }));
}

/**
 * Every milestone name once, earliest due date first, undated by count, `None` last, with counts under the repo and search filters.
 * @req FR:reactor/board-page/filter.milestone
 * @req FR:reactor/board-page/filter.milestone.sort
 * @req FR:reactor/board-page/filter.milestone.name
 * @req FR:reactor/board-page/filter.counts
 */
export function milestoneChips(rows: QueueRow[], s: Sel): MilestoneChip[] {
  const all = tally(rows, msKey);
  const shown = tally(visible(rows, s, 'milestones'), msKey);
  const chips = new Map<string, MilestoneChip>();
  for (const r of rows) {
    const key = msKey(r);
    const c = chips.get(key) ?? { key, name: r.detail?.milestone?.name ?? '', repos: [], count: shown.get(key) ?? 0 };
    if (!c.repos.some((x) => x.repo === r.repo)) c.repos.push({ repo: r.repo, emoji: emojiOf(r) });
    const due = r.detail?.milestone?.dueOn;
    if (due && (!c.dueOn || Date.parse(due) < Date.parse(c.dueOn))) c.dueOn = due;
    chips.set(key, c);
  }
  return [...chips.values()].sort((a, b) => {
    if (a.key === NONE || b.key === NONE) return a.key === NONE ? 1 : -1;
    if (a.dueOn && b.dueOn) return Date.parse(a.dueOn) - Date.parse(b.dueOn);
    if (a.dueOn || b.dueOn) return a.dueOn ? -1 : 1;
    return (all.get(b.key) ?? 0) - (all.get(a.key) ?? 0) || a.key.localeCompare(b.key);
  });
}

/**
 * The menu order: repo name, then due date with undated last, then milestone name; `None` last.
 * @req FR:reactor/board-page/filter.milestone.menu.sort
 */
export function milestoneMenu(chips: MilestoneChip[]): MilestoneChip[] {
  const repo = (m: MilestoneChip) => m.repos.map((r) => r.repo.split('/')[1] ?? r.repo).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))[0]?.toLowerCase() ?? '';
  const due = (m: MilestoneChip) => (m.dueOn ? Date.parse(m.dueOn) : Number.POSITIVE_INFINITY);
  return [...chips].sort((a, b) => {
    if (a.key === NONE || b.key === NONE) return a.key === NONE ? 1 : -1;
    return repo(a).localeCompare(repo(b)) || (due(a) === due(b) ? 0 : due(a) < due(b) ? -1 : 1) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

/** The latest milestone of each repo, one line each, for the `Latest` chip tip. @req FR:reactor/board-page/filter.milestone.latest.tip */
export function latestTip(rows: QueueRow[]): string[] {
  const by = new Map<string, string>();
  for (const r of rows) if (r.detail?.latest && r.detail.milestone && !by.has(r.repo)) by.set(r.repo, `${r.repo.split('/')[1] ?? r.repo} ${r.detail.milestone.name}${r.detail.milestone.dueOn ? ` (${r.detail.milestone.dueOn.slice(0, 10)})` : ''}`);
  return [...by.values()];
}

/** Rows marked `latest` under the repo and search filters. @req FR:reactor/board-page/filter.milestone.latest */
export const latestCount = (rows: QueueRow[], s: Sel): number => visible(rows, s, 'milestones').filter((r) => r.detail?.latest).length;
