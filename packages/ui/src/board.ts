/**
 * Board logic with no React: grouping, filters, chips, and counts.
 */
import { GROUP_ORDER, GROUP_TREE, NEEDS_ME_GROUPS, PARENT_ORDER, isNeedsMe, parentOf, type ActionKind, type FlagKind, type GroupId, type ParentId, type QueueRow, type RowDetail } from '@xerilium/catalyst-queue/schema';
import { repoLabel } from '@xerilium/catalyst-queue/settings';
import { repoIconOf } from './repoIcon';

/** The selection of the `Latest` chip and of rows with no milestone. */
export const LATEST = 'latest';
export const NONE = 'none';

export interface Sel { repos: string[]; milestones: string[]; search: string; /** The Needs me view is on. Counts only: the list takes it through `groupRows`. */ needs?: boolean; /** The Pinned view is on: only the pinned rows. @req FR:reactor/board-page/filter.pinned */ pinned?: boolean }
export interface RepoChip { repo: string; emoji: string; count: number }
export interface Container { name: string; chips: RepoChip[] }
export interface MilestoneChip { key: string; name: string; /** Each repo that has the milestone, with its emoji. */ repos: { repo: string; emoji: string }[]; dueOn?: string; count: number }

/** `owner/repo#n`, the key of a saved action. @req FR:reactor/queue/$pr-action */
export const rowKey = (r: Pick<QueueRow, 'repo' | 'number'>) => `${r.repo}#${r.number}`;

/** The identity of a row in a count: a follow-up by its id, a PR by its key. */
export const idOfRow = (r: QueueRow): string => { const { followup: f, suggestion: g } = r as { followup?: { id: string }; suggestion?: { id: string } }; return f ? `followup:${f.id}` : g ? `suggestion:${g.id}` : rowKey(r); };

/**
 * The one count of a list: the distinct PRs (and follow-ups) in it.
 * Every badge, group header, title, and Focus path reads a count through this, so a number is always what its list shows.
 * @req FR:reactor/board-page/filter.counts.one-source
 */
export const countOf = (rows: readonly QueueRow[]): number => new Set(rows.map(idOfRow)).size;

/** The milestone key of a row: its name, shared by every repo, or `none`. */
export const msKey = (r: QueueRow): string => r.detail?.milestone?.name ?? NONE;

/** The icon (an emoji or a Fluent icon) a row carries for its repo, else a fixed one. @req FR:reactor/board-page/filter.repo.emoji */
export const emojiOf = (r: Pick<QueueRow, 'repo' | 'detail'>): string => repoIconOf(r.repo, r.detail?.emoji);

/** Group ids older saved lists carry. */
const LEGACY: Record<string, GroupId> = { 'autopilot-review': 'pending' };
/** The leaf group of a row; an id the page does not know sits in Does not fit. */
export const groupOfRow = (r: Pick<QueueRow, 'group'>): GroupId => (GROUP_ORDER.includes(r.group as GroupId) ? (r.group as GroupId) : LEGACY[r.group ?? ''] ?? 'fit');

/** The rows in score order; a row with no score, as a follow-up, keeps its place after them. */
export const byRank = (rows: QueueRow[]): QueueRow[] => [...rows].sort((a, b) => (a.detail?.rank ?? Number.MAX_SAFE_INTEGER) - (b.detail?.rank ?? Number.MAX_SAFE_INTEGER));

/**
 * The ranked list: the PRs that need the owner, or the pinned ones in the Pinned view, in score order.
 * @req FR:reactor/board-page/open.list.ranked
 * @req FR:reactor/board-page/open.list.ranked.pinned
 */
export const rankedRows = (shown: QueueRow[], needsMe: boolean): QueueRow[] => byRank(needsMe ? shown.filter((r) => isNeedsMe(groupOfRow(r)) || groupOfRow(r) === 'pinned') : shown);

/**
 * One section per non-empty leaf group, in group order.
 * @req FR:reactor/board-page/open.groups
 * @req FR:reactor/queue/list.rank
 */
// @req FR:reactor/board-page/open.groups.filtered
export function groupRows(rows: QueueRow[], needsMe = false): { id: GroupId; rows: QueueRow[] }[] {
  return GROUP_ORDER.filter((id) => !needsMe || id === 'pinned' || NEEDS_ME_GROUPS.includes(id)).map((id) => {
    const own = rows.filter((r) => groupOfRow(r) === id);
    // A row a mark moved here takes its place by score. The host orders Queued for AI by its own processing order.
    return { id, rows: id === 'pending' ? own : byRank(own) };
  }).filter((g) => g.rows.length > 0);
}

/**
 * The one rule of sub-groups, for every group: rows are all in sub-groups or all flat, never mixed; sub-groups show only when two or more are not empty; a lone one shows flat.
 * Returns the non-empty sub-groups in order, or undefined for a flat list. A row with no sub-group beside rows that have one is a defect, and fails the build.
 * @req FR:reactor/board-page/open.groups.sub.rule
 */
export function subgroups<T>(rows: T[], order: readonly string[], classify: (r: T) => string | undefined): { id: string; rows: T[] }[] | undefined {
  const keyed = rows.map((r) => [classify(r), r] as const);
  const homeless = keyed.filter(([k]) => k === undefined || !order.includes(k));
  if (homeless.length === rows.length) return undefined;
  if (homeless.length) throw new Error('A group has loose rows beside its sub-groups.');
  const subs = order.map((id) => ({ id, rows: keyed.filter(([k]) => k === id).map(([, r]) => r) })).filter((s) => s.rows.length);
  return subs.length >= 2 ? subs : undefined;
}

/** The sub-groups of Needs decision, in order. @req FR:reactor/board-page/open.groups.decision.subs */
export const DECISION_SUBS = ['questions', 'approvals', 'followups', 'escalations'] as const;
export type DecisionSub = (typeof DECISION_SUBS)[number];
/** The sub-group of a row of Needs decision: every row has one. */
export function decisionKind(r: QueueRow): DecisionSub {
  if (('followup' in r && (r as { followup?: unknown }).followup) || 'suggestion' in r) return 'followups';
  const a = r.detail?.question?.action;
  if (r.detail?.question && !a) return 'questions';
  return a === 'assist' ? 'approvals' : 'escalations';
}

/** One entry of the Layered board: a group that stands alone, or a parent with its non-empty sub-groups. */
export type Layer = { id: GroupId; rows: QueueRow[]; /** The title of the parent, for a lone sub-group shown flat. */ title?: string } & { parent?: undefined } | { id: ParentId; parent: true; count: number; needs: boolean; groups: { id: GroupId; rows: QueueRow[] }[] };

/**
 * The board in order: each parent group stands where its first sub-group stands, with the rolled-up count.
 * @req FR:reactor/board-page/open.groups.layered
 * @req FR:reactor/board-page/open.groups.layered.count
 * @req FR:reactor/board-page/open.groups.layered.filtered
 */
export function layers(groups: { id: GroupId; rows: QueueRow[] }[]): Layer[] {
  const out: Layer[] = [];
  for (const g of groups) {
    const p = parentOf(g.id);
    if (!p) { out.push(g); continue; }
    if (out.some((l) => l.id === p)) continue;
    const kids = GROUP_TREE[p].flatMap((id) => groups.filter((x) => x.id === id));
    out.push({ id: p, parent: true, count: countOf(kids.flatMap((k) => k.rows)), needs: kids.some((k) => isNeedsMe(k.id)), groups: kids });
  }
  return out;
}

/**
 * How many rows sit in the Needs me groups, for the window title.
 * @req FR:reactor/board-page/open.brand.window
 */
export const needsMeCount = (rows: QueueRow[]): number => countOf(rows.filter((r) => isNeedsMe(groupOfRow(r))));

/**
 * The groups open on first load: the sub-groups that default open and the parents that hold them.
 * @req FR:reactor/board-page/keep.defaults
 */
export const DEFAULT_OPEN: readonly (GroupId | ParentId)[] = ['pinned', 'approval', 'review', 'decision', 'live-active', 'live', ...PARENT_ORDER.filter((p) => GROUP_TREE[p].some((g) => ['approval', 'review', 'decision', 'live-active', 'live'].includes(g)))];

/**
 * A group is open when the owner opened it, else by default. A filter never changes it.
 * @req FR:reactor/board-page/keep.defaults
 * @req FR:reactor/board-page/keep.owner
 * @req FR:reactor/board-page/keep.filters
 * @req FR:reactor/board-page/open.groups.layered.state
 * @req FR:reactor/board-page/keep.defaults.top
 * @req FR:reactor/board-page/keep.defaults.sub
 * @req FR:reactor/board-page/keep.owner.only
 * @req FR:reactor/board-page/keep.owner.layout
 */
// @req FR:reactor/board-page/keep.defaults.queued
export const isOpen = (open: Record<string, boolean>, id: GroupId | ParentId, layout: 'layered' | 'flat' = 'flat'): boolean =>
  open[id] ?? (layout === 'layered' && !!parentOf(id as GroupId) ? true : DEFAULT_OPEN.includes(id));

/**
 * The open states the owner chose: it drops each state an older build wrote as the default, as those were never a toggle.
 * @req FR:reactor/board-page/keep.owner.migrate
 */
export const ownOpen = (open: Record<string, boolean>): Record<string, boolean> =>
  Object.fromEntries(Object.entries(open).filter(([id, v]) => v !== DEFAULT_OPEN.includes(id as GroupId)));

/** True when the rows of a group show: it is open, and in the Layered layout its parent is open too. */
export const rowsShown = (open: Record<string, boolean>, id: GroupId, layout: 'layered' | 'flat'): boolean => {
  const p = parentOf(id);
  return isOpen(open, id, layout) && (layout === 'flat' || !p || isOpen(open, p, layout));
};

const hasRepo = (s: Sel, r: QueueRow) => s.repos.length === 0 || s.repos.includes(r.repo);
const hasMs = (s: Sel, r: QueueRow) => s.milestones.length === 0 || s.milestones.some((m) => (m === LATEST ? !!r.detail?.latest : m === msKey(r)));
/** The type prefix of a title and the owner of a repo are not searchable, as on the PR board. */
const hasText = (s: Sel, r: QueueRow) => {
  const q = s.search.trim().toLowerCase().replace(/^#/, '');
  return !q || String(r.number).includes(q) || [r.title.replace(/^\w+(\([^)]*\))?!?:\s*/, ''), r.detail?.subject ?? '', repoName(r.repo), baseName(r.repo), r.detail?.feature ?? ''].some((x) => x.toLowerCase().includes(q));
};

/**
 * Rows that pass the repo, milestone, and search filters; `skip` leaves one filter out.
 * @req FR:reactor/board-page/filter.search
 * @req FR:reactor/board-page/filter.combine
 * @req FR:reactor/board-page/filter.milestone.multi
 * @req FR:reactor/board-page/filter.milestone.latest
 */
/** A PR is in a view once: a second row of the same PR or follow-up is dropped, so it sits in one leaf and counts once. @req FR:reactor/board-page/filter.counts.one-source */
export const once = (rows: QueueRow[]): QueueRow[] => { const seen = new Set<string>(); return rows.filter((r) => { const k = idOfRow(r); if (seen.has(k)) return false; seen.add(k); return true; }); };

export function visible(rows: QueueRow[], s: Sel, skip?: 'repos' | 'milestones'): QueueRow[] {
  // A pinned row ignores the filters. @req FR:reactor/board-page/act.pin.filters
  return once(rows).filter((r) => r.group === 'pinned' || (skip === 'repos' || hasRepo(s, r)) && (skip === 'milestones' || hasMs(s, r)) && hasText(s, r));
}

/**
 * The rows the list shows. Pinned PRs add to every filter; the Pinned view alone narrows to them.
 * @req FR:reactor/board-page/filter.pinned.add
 * @req FR:reactor/board-page/filter.pinned.count
 */
export function listRows(rows: QueueRow[], s: Sel): QueueRow[] {
  return s.pinned && !s.needs ? once(rows).filter((r) => groupOfRow(r) === 'pinned' && hasRepo(s, r) && hasMs(s, r) && hasText(s, r)) : visible(rows, s).filter((r) => groupOfRow(r) !== 'pinned' || hasText(s, r));
}

/**
 * The matches of a search that the view does not show: the PRs of the whole queue, less those on screen, the ones that match more of the filters in force first.
 * @req FR:reactor/board-page/filter.search.outside
 * @req FR:reactor/board-page/filter.search.outside.order
 */
export function outsideMatches(rows: QueueRow[], s: Sel, shown: ReadonlySet<string>): QueueRow[] {
  if (!s.search.trim()) return [];
  const score = (r: QueueRow): number => [s.repos.length > 0 && hasRepo(s, r), s.milestones.length > 0 && hasMs(s, r), !!s.needs && isNeedsMe(groupOfRow(r)), !!s.pinned && groupOfRow(r) === 'pinned'].filter(Boolean).length;
  return once(rows).filter((r) => !(r as { followup?: unknown }).followup && !('suggestion' in r) && !shown.has(idOfRow(r)) && hasText(s, r))
    .sort((a, b) => score(b) - score(a) || GROUP_ORDER.indexOf(groupOfRow(a)) - GROUP_ORDER.indexOf(groupOfRow(b)));
}

/**
 * The PRs of the searched number that the last read saw and keeps off the list, in the repos in view. It asks GitHub nothing.
 * @req FR:reactor/board-page/filter.search.outside.hidden
 */
export function hiddenByNumber(hidden: readonly { url: string }[], s: Sel): { repo: string; number: number; url: string }[] {
  const n = /^#?(\d+)$/.exec(s.search.trim())?.[1];
  if (!n) return [];
  return hidden.flatMap(({ url }) => {
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(url);
    return m && m[2] === n && (!s.repos.length || s.repos.some((r) => r.toLowerCase() === m[1]!.toLowerCase())) ? [{ repo: m[1]!, number: Number(n), url }] : [];
  });
}

/**
 * The rows a count stands for: those the list shows under the filters and the view, with no pinned and no snoozed row. The tiles and the header count only through this.
 * @req FR:reactor/board-page/filter.counts.same
 * @req FR:reactor/board-page/filter.counts.one-source
 */
export function counted(rows: QueueRow[], s: Sel, skip?: 'repos' | 'milestones'): QueueRow[] {
  // With Needs me on, the pinned rows only add to the list, so the count is that of Needs me.
  if (s.pinned && !s.needs) return listRows(rows, skip ? { ...s, [skip]: [] } : s);
  return visible(rows, s, skip).filter((r) => { const g = groupOfRow(r); return g !== 'pinned' && g !== 'snoozed' && (!s.needs || isNeedsMe(g)); });
}

/** The Pinned count: the rows the board shows with Pinned selected. @req FR:reactor/board-page/filter.pinned.count */
export const pinnedCount = (rows: QueueRow[], s: Sel): number => countOf(groupRows(listRows(rows, { ...s, pinned: true }), !!s.needs).flatMap((g) => g.rows));

const tally = (rows: QueueRow[], by: (r: QueueRow) => string) => { const m = new Map<string, number>(); const seen = new Set<string>(); for (const r of rows) { const k = `${by(r)}\u0001${idOfRow(r)}`; if (seen.has(k)) continue; seen.add(k); m.set(by(r), (m.get(by(r)) ?? 0) + 1); } return m; };

const firstRank = (first: string[], repo: string) => { const i = first.findIndex((f) => f.toLowerCase() === repo.toLowerCase() || f.toLowerCase() === (repo.split('/')[1] ?? '').toLowerCase()); return i; };

/**
 * Repo chips in their collection containers. Order uses the unfiltered counts; shown counts use the other filters.
 * @req FR:reactor/board-page/filter.repo
 * @req FR:reactor/board-page/filter.repo.group
 * @req FR:reactor/board-page/filter.repo.sort
 * @req FR:reactor/board-page/filter.repo.order
 * @req FR:reactor/board-page/filter.repo.emoji
 * @req FR:reactor/board-page/filter.counts
 * @req FR:reactor/board-page/filter.counts.order
 * @req FR:reactor/board-page/filter.counts.zero
 * @req FR:reactor/board-page/filter.repo.ties
 */
export function repoChips(rows: QueueRow[], s: Sel, collections: string[] = [], firstRepos: string[] = []): Container[] {
  const all = tally(rows, (r) => r.repo);
  const shown = tally(counted(rows, s, 'repos'), (r) => r.repo);
  const collection = new Map(rows.map((r) => [r.repo, r.collection] as const));
  const names = [...new Set(collection.values())];
  // A repo has one icon: the one a row of it carries wins over the default of a row that has none.
  const emoji = new Map<string, string>();
  for (const r of rows) if (!emoji.has(r.repo) || r.detail?.emoji) emoji.set(r.repo, emojiOf(r));
  const rank = (n: string) => { const i = collections.indexOf(n); return i < 0 ? collections.length : i; };
  const total = (n: string) => [...all].reduce((t, [repo, c]) => t + (collection.get(repo) === n ? c : 0), 0);
  return names.sort((a, b) => rank(a) - rank(b) || total(b) - total(a) || a.localeCompare(b)).map((name) => ({
    name,
    chips: [...all].filter(([repo]) => collection.get(repo) === name).sort((a, b) => b[1] - a[1] || firstRank(firstRepos, a[0]) - firstRank(firstRepos, b[0]) || a[0].localeCompare(b[0])).map(([repo]) => ({ repo, emoji: emoji.get(repo)!, count: shown.get(repo) ?? 0 })),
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
  const shown = tally(counted(rows, s, 'milestones'), msKey);
  const chips = new Map<string, MilestoneChip>();
  for (const r of rows) {
    const key = msKey(r);
    const c = chips.get(key) ?? { key, name: r.detail?.milestone?.name ?? '', repos: [], count: shown.get(key) ?? 0 };
    if (!c.repos.some((x) => x.repo === r.repo)) c.repos.push({ repo: r.repo, emoji: emojiOf(r) });
    const due = r.detail?.milestone?.dueOn;
    if (due && (!c.dueOn || Date.parse(due) < Date.parse(c.dueOn))) c.dueOn = due;
    chips.set(key, c);
  }
  void all;
  return [...chips.values()].sort(compareMilestones);
}

/** The numbers of a version name (`v0.4.3`, `0.11`), or undefined for a name that is not a version. */
export const semverOf = (name: string): number[] | undefined => { const m = /^v?(\d+(?:\.\d+)*)$/i.exec(name.trim()); return m ? m[1]!.split(".").map(Number) : undefined; };

/**
 * The one order of milestones, for the rail, the menu, and the pins: the alias of the repo A to Z, then the version oldest first, the next release first (v0.4.3, v0.4.4, v0.5, v0.5.1, v0.6), then the names that are no version in natural order (P2 before P10); `None` last.
 * @req FR:reactor/board-page/filter.milestone.menu.sort
 */
export function compareMilestones(a: MilestoneChip, b: MilestoneChip): number {
  if (a.key === NONE || b.key === NONE) return a.key === NONE ? (b.key === NONE ? 0 : 1) : -1;
  const alias = (m: MilestoneChip) => m.repos.map((r) => repoName(r.repo)).sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()))[0]?.toLowerCase() ?? "";
  const byAlias = alias(a).localeCompare(alias(b));
  if (byAlias) return byAlias;
  const va = semverOf(a.name); const vb = semverOf(b.name);
  if (va && vb) {
    for (let i = 0; i < Math.max(va.length, vb.length); i++) { const d = (va[i] ?? 0) - (vb[i] ?? 0); if (d) return d; }
    return 0;
  }
  if (va || vb) return va ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

/** The same order for a repo alias and a milestone name, for a list that holds no chip (the Start Focus dialog). */
export const compareAliasMilestone = (a: { alias: string; milestone: string }, b: { alias: string; milestone: string }): number =>
  compareMilestones({ key: a.milestone, name: a.milestone, repos: [{ repo: a.alias, emoji: '' }], count: 0 }, { key: b.milestone, name: b.milestone, repos: [{ repo: b.alias, emoji: '' }], count: 0 });

/**
 * The menu order, the one order of `compareMilestones`.
 * @req FR:reactor/board-page/filter.milestone.menu.sort
 */
export function milestoneMenu(chips: MilestoneChip[]): MilestoneChip[] {
  return [...chips].sort(compareMilestones);
}

/** The latest milestone of each repo, one line each, for the `Latest` chip tip. @req FR:reactor/board-page/filter.milestone.latest.tip */
export function latestTip(rows: QueueRow[]): string[] {
  const by = new Map<string, string>();
  for (const r of rows) if (r.detail?.latest && r.detail.milestone && !by.has(r.repo)) by.set(r.repo, `${repoName(r.repo)} ${r.detail.milestone.name}${r.detail.milestone.dueOn ? ` (${r.detail.milestone.dueOn.slice(0, 10)})` : ''}`);
  return [...by.values()];
}

/** The repo name without the owner. */
export const baseName = (repo: string): string => repo.split('/')[1] ?? repo;

let NAMES: Record<string, string> = {};
/** Sets the display names the page uses until the next list. @req FR:reactor/board-page/filter.repo.tip */
export const setRepoNames = (names: Record<string, string> = {}): void => { NAMES = names; };

/** The friendly name of a repo or a PR key, else `owner / repo`, from the names of the last list. @req FR:reactor/board-page/names.label */
export const repoTitle = (repoOrKey: string): string => repoLabel(repoOrKey, NAMES);

/** The friendly name of a repo, else `owner/repo` as is. */
export const repoFriendly = (repo: string): string => NAMES[repo.toLowerCase()] ?? repo;

/** The display name of a repo, else its name without the owner. @req FR:reactor/board-page/filter.repo.tip */
import { prRef } from '@xerilium/catalyst-queue/prRef';
/** A PR as the owner reads it: "{alias} {n}", from the repo. @req FR:reactor/board-page/ui.pr-ref */
export const prName = (repo: string, n: number | string): string => prRef(repoName(repo), n);
export const repoName = (repo: string): string => NAMES[repo.toLowerCase()] ?? baseName(repo);

export const PULLS = (repo: string, ms?: string): string => `https://github.com/${repo}/pulls${ms === undefined ? '' : `?q=${encodeURIComponent(`is:pr is:open${ms === NONE ? ' no:milestone' : ` milestone:"${ms}"`}`)}`}`;

export interface FooterColumn { name: string; repos: { repo: string; name: string; url: string }[]; wide: boolean }

/**
 * The repo links of the footer: one column per collection, repo names alphabetical, each to its open PR list.
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.flyout
 * @req FR:reactor/board-page/filter.scope.flyout
 */
export function footerColumns(rows: QueueRow[], collections: string[] = [], known: { repo: string; collection: string }[] = []): FooterColumn[] {
  const collection = new Map<string, string>();
  for (const k of known) if (![...collection.keys()].some((r) => r.toLowerCase() === k.repo.toLowerCase())) collection.set(k.repo, k.collection);
  for (const r of rows) { for (const k of [...collection.keys()]) if (k.toLowerCase() === r.repo.toLowerCase()) collection.delete(k); collection.set(r.repo, r.collection); }
  const rank = (n: string) => { const i = collections.indexOf(n); return i < 0 ? collections.length : i; };
  const cols = [...new Set(collection.values())].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((name) => ({ name, repos: [...collection].filter(([, p]) => p === name).map(([repo]) => ({ repo, name: baseName(repo), url: PULLS(repo) })) }));
  // The Other collection joins the column before it. @req FR:reactor/board-page/filter.scope.flyout
  const at = cols.findIndex((c) => c.name === OTHER);
  if (at > 0) { cols[at - 1] = { name: `${cols[at - 1]!.name} & other`, repos: [...cols[at - 1]!.repos, ...cols[at]!.repos] }; cols.splice(at, 1); }
  return cols.map((c) => { const repos = c.repos.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.repo.localeCompare(b.repo)); return { name: c.name, repos, wide: repos.length > 8 }; });
}

const OTHER = 'Other';

/**
 * The links of the Filtered row: each selected repo, narrowed to each selected milestone or to none.
 * @req FR:reactor/board-page/filter.scope.flyout
 */
export function filteredLinks(rows: QueueRow[], s: Sel): { repo: string; name: string; ms?: string; url: string }[] {
  if (!s.repos.length && !s.milestones.length) return [];
  const base = { ...s, search: '' };
  const pairs = new Map<string, { repo: string; ms?: string }>();
  for (const r of visible(rows, base).filter((x) => groupOfRow(x) !== 'pinned')) if (!pairs.has(`${r.repo}\u0001${s.milestones.length ? msKey(r) : ''}`)) pairs.set(`${r.repo}\u0001${s.milestones.length ? msKey(r) : ''}`, { repo: r.repo, ms: s.milestones.length ? msKey(r) : undefined });
  if (s.repos.length && !s.milestones.length) for (const repo of s.repos) pairs.set(`${repo}\u0001`, { repo });
  return [...pairs.values()].sort((a, b) => baseName(a.repo).toLowerCase().localeCompare(baseName(b.repo).toLowerCase()) || String(a.ms).localeCompare(String(b.ms))).map((p) => ({ ...p, name: baseName(p.repo), url: PULLS(p.repo, p.ms) }));
}

// @req FR:reactor/board-page/filter.milestone.latest.count
/** Rows marked `latest` under the repo and search filters. @req FR:reactor/board-page/filter.milestone.latest */
export const latestCount = (rows: QueueRow[], s: Sel, needsMe = false): number => countOf(counted(rows, { ...s, needs: needsMe || s.needs }, 'milestones').filter((r) => r.detail?.latest));

/**
 * The rows as the owner's marks put them, before the host answers: a row with a queued request or a comment sits in Queued for AI,
 * a snoozed row sits in Snoozed, and a flag the owner just set shows at once (a live test flag moves the row to Needs live test).
 * @req FR:reactor/board-page/act.mark.group
 * @req FR:reactor/board-page/open.groups.snoozed
 */
export function applyMarks(rows: QueueRow[], actions: Record<string, { kind: ActionKind; until?: string }>, comments: Record<string, unknown>, flags: Record<string, { kind: FlagKind; on: boolean; drop?: FlagKind[] }> = {}, now = Date.now(), pins: Record<string, boolean> = {}): QueueRow[] {
  const out: QueueRow[] = [];
  for (const r of rows) {
    const key = rowKey(r);
    // A snooze whose end has passed no longer holds the row. @req FR:reactor/board-page/open.groups.snoozed.hold
    const held = actions[key];
    const act = held?.kind === 'snooze' && held.until && Date.parse(held.until) <= now ? undefined : held;
    const flag = flags[key];
    let row = r;
    if (flag) {
      const have = (r.detail?.flags ?? []).filter((f) => f !== flag.kind && !(flag.drop ?? []).includes(f));
      row = { ...row, detail: { ...(row.detail as RowDetail), flags: flag.on ? [...have, flag.kind] : have } };
      if (flag.kind === 'live' && flag.on && !act && comments[key] === undefined && row.group !== 'live' && row.group !== 'live-active') row = { ...row, group: 'live' };
    }
    // A pin or unpin shows at once; the host answer replaces it. @req FR:reactor/board-page/act.pin
    const pin = pins[key];
    if (pin === true && row.group !== 'pinned') row = { ...row, group: 'pinned', detail: { ...(row.detail as RowDetail), pinned: true, pinnedFrom: row.group } };
    else if (pin === false && row.group === 'pinned') row = { ...row, group: row.detail?.pinnedFrom ?? 'fit', detail: { ...(row.detail as RowDetail), pinned: false } };
    if (pin !== undefined) { out.push(row); continue; }
    if (act?.kind === 'snooze') row = { ...row, group: 'snoozed', detail: { ...(row.detail as RowDetail), ...(act.until ? { snoozedUntil: act.until } : {}) } };
    else if (act || comments[key] !== undefined) row = row.group === 'pending' ? row : { ...row, group: 'pending' };
    out.push(row);
  }
  return out;
}
