import type { QueueRow } from '@xerilium/catalyst-queue/schema';

/** What the owner can include before Focus starts. @req FR:reactor/focus/pre */
export interface PreOptions {
  /** The view holds pinned PRs. */
  pinned: boolean;
  /** The milestones in the view, each on by default. */
  milestones: string[];
  /** A milestone is in the view, so the PRs with none can come too. */
  noMilestone: boolean;
  /** The milestones of the repos that the view leaves out. */
  others: string[];
  /** A filter limits the view, so the rest of the repo PRs can come too. */
  all: boolean;
}

/** The boxes the owner ticked. */
export interface PreChoice { pinned: boolean; ms: Record<string, boolean>; noMs: boolean; other: Record<string, boolean>; all: boolean }

/** The rows the dialog works on: the whole board, the repo and search rows, and the rows of the view. */
export interface PreInput { board: QueueRow[]; repo: QueueRow[]; view: QueueRow[]; milestones: string[] }

const keyOf = (r: QueueRow) => `${r.repo}#${r.number}`;
const msOf = (r: QueueRow) => r.detail?.milestone?.name;

/** The checkboxes the view offers, from the PRs it holds. @req FR:reactor/focus/pre */
export function preOptions(i: PreInput): PreOptions {
  const inView = new Set(i.view.map(keyOf));
  const others = new Set(i.repo.filter((r) => !inView.has(keyOf(r)) && msOf(r) && !i.milestones.includes(msOf(r)!)).map((r) => msOf(r)!));
  return {
    pinned: i.view.some((r) => r.detail?.pinned),
    milestones: i.milestones,
    noMilestone: i.milestones.length > 0,
    others: i.milestones.length > 0 ? [...others] : [],
    all: i.board.some((r) => !inView.has(keyOf(r))),
  };
}

/** True when the dialog has at least one box to show. @req FR:reactor/focus/pre.skip */
export const hasChoice = (o: PreOptions): boolean => o.pinned || o.milestones.length > 0 || o.others.length > 0 || o.all;

/** The boxes as the dialog opens: each milestone in the view on, the rest off. */
export const preDefault = (o: PreOptions): PreChoice => ({ pinned: false, ms: Object.fromEntries(o.milestones.map((m) => [m, true])), noMs: false, other: {}, all: false });

/** The PRs the boxes pick. @req FR:reactor/focus/pre */
export function preRows(i: PreInput, c: PreChoice): QueueRow[] {
  const inView = new Set(i.view.map(keyOf));
  const inRepo = new Set(i.repo.map(keyOf));
  return i.board.filter((r) => {
    if (r.detail?.pinned && !c.pinned) return false;
    if (c.all) return true;
    const ms = msOf(r);
    if (i.milestones.length === 0) return inView.has(keyOf(r));
    if (!inRepo.has(keyOf(r)) && !inView.has(keyOf(r))) return false;
    if (!ms) return c.noMs;
    return i.milestones.includes(ms) ? c.ms[ms] === true : c.other[ms] === true;
  });
}

/** The line of numbers under the title: PRs, files, and lines of the chosen PRs. @req FR:reactor/focus/pre.kpis */
export function preKpis(rows: QueueRow[]): { prs: number; files: number; lines: number } {
  let files = 0; let lines = 0;
  for (const r of rows) { const s = r.detail?.size; if (s) { files += s.files; lines += s.added + s.deleted; } }
  return { prs: rows.length, files, lines };
}
