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

/** The milestones the boxes list: the ones the filter picks, or else the ones the view holds. */
const viewMs = (i: PreInput): string[] => (i.milestones.length ? i.milestones : [...new Set(i.view.map(msOf).filter((m): m is string => !!m))]);

/** The checkboxes the view offers, from the whole board. @req FR:reactor/focus/pre.widen */
export function preOptions(i: PreInput): PreOptions {
  const inView = new Set(i.view.map(keyOf));
  const ms = viewMs(i);
  const others = new Set(i.board.filter((r) => !inView.has(keyOf(r)) && msOf(r) && !ms.includes(msOf(r)!)).map((r) => msOf(r)!));
  return {
    pinned: i.view.some((r) => r.detail?.pinned),
    milestones: ms,
    noMilestone: ms.length > 0 && i.board.some((r) => !msOf(r)),
    others: [...others],
    all: i.board.some((r) => !inView.has(keyOf(r))),
  };
}

/** True when the dialog has at least one box to show. @req FR:reactor/focus/pre.skip */
export const hasChoice = (o: PreOptions): boolean => o.pinned || o.milestones.length > 1 || o.noMilestone || o.others.length > 0 || o.all;

/** The boxes as the dialog opens: it covers the view, and the rest is off. */
export const preDefault = (o: PreOptions, i: PreInput): PreChoice => ({ pinned: false, ms: Object.fromEntries(o.milestones.map((m) => [m, true])), noMs: i.milestones.length === 0 && i.view.some((r) => !msOf(r)), other: {}, all: false });

/** The PRs the boxes pick. @req FR:reactor/focus/pre */
export function preRows(i: PreInput, c: PreChoice): QueueRow[] {
  const inView = new Set(i.view.map(keyOf));
  const inRepo = new Set(i.repo.map(keyOf));
  const ms0 = viewMs(i);
  return i.board.filter((r) => {
    if (r.detail?.pinned && !c.pinned) return false;
    if (c.all) return true;
    const ms = msOf(r);
    if (inView.has(keyOf(r))) return !ms ? c.noMs : ms0.includes(ms) ? c.ms[ms] === true : c.other[ms] === true;
    if (!ms) return inRepo.has(keyOf(r)) && c.noMs;
    return !ms0.includes(ms) && c.other[ms] === true;
  });
}

/** The line of numbers under the title: PRs, files, and lines of the chosen PRs. @req FR:reactor/focus/pre.kpis */
export function preKpis(rows: QueueRow[]): { prs: number; files: number; lines: number; spec: number } {
  let files = 0; let lines = 0; let spec = 0;
  for (const r of rows) { const s = r.detail?.size; if (s) { files += s.files; lines += s.added + s.deleted; } spec += r.detail?.xeLines ?? 0; }
  return { prs: rows.length, files, lines, spec };
}
