import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { focusQueue, type FocusMode } from '@xerilium/catalyst-queue/focus';
import { compareAliasMilestone, repoName } from '../board';

/**
 * The rows the dialog works on: the PRs of the current view, the other PRs of the view's repos, and the pinned PRs.
 * @req FR:reactor/focus/pre.base
 */
export interface PreInput {
  /** The PRs of the current view: the list rows, with no pinned PR, or the pinned PRs when Pinned is the view. */
  view: QueueRow[];
  /** The PRs of the view's repos, whatever the milestone filter. */
  pool: QueueRow[];
  /** Every PR of the board that is not pinned, for `Include all repos`. */
  board: QueueRow[];
  /** Every pinned PR. */
  pinned: QueueRow[];
  /** The view is Pinned itself. */
  viewIsPinned: boolean;
}

/** One checkbox: the PRs it adds, and whether it is on as the dialog opens. */
export interface PreBox {
  id: string; kind: 'pair' | 'none' | 'other' | 'pinned' | 'repos';
  /** The alias of the repo, for a pair and for other PRs. */
  alias?: string; milestone?: string;
  rows: QueueRow[]; on: boolean;
}

const keyOf = (r: QueueRow) => `${r.repo}#${r.number}`;

/** The rows that Focus serves, in its order: the button, the dialog, and the cards read this one list. @req FR:reactor/focus/queue.one */
export function servedRows(rows: QueueRow[], now: number, choice: { mode?: FocusMode | undefined; boxMinutes?: number | undefined } = {}, saved?: { done?: string[]; snoozed?: string[] }): QueueRow[] {
  return focusQueue(rows, { now, ...(choice.mode ? { mode: choice.mode } : {}), ...(choice.boxMinutes !== undefined ? { boxMinutes: choice.boxMinutes } : {}), done: saved?.done ?? [], snoozed: saved?.snoozed ?? [] }).map((c) => c.row);
}
const msOf = (r: QueueRow) => r.detail?.milestone?.name;

/**
 * The boxes of the dialog. Each PR sits in one box only, so the count of the boxes ticked is the count of the PRs they pick.
 * @req FR:reactor/focus/pre.milestone
 * @req FR:reactor/focus/pre.nomilestone
 * @req FR:reactor/focus/pre.other
 * @req FR:reactor/focus/pre.pinned
 * @req FR:reactor/focus/pre.scope
 * @req FR:reactor/focus/pre.base.pinned
 * @req FR:reactor/focus/pre.alias
 * @req FR:reactor/focus/pre.repos
 */
export function preBoxes(i: PreInput): PreBox[] {
  const inView = new Set(i.view.map(keyOf));
  const pairs = new Map<string, PreBox>();
  const none: QueueRow[] = [];
  for (const r of i.view) {
    const ms = msOf(r);
    if (!ms) { none.push(r); continue; }
    const id = `ms-${repoName(r.repo)}-${ms}`;
    const b = pairs.get(id) ?? { id, kind: 'pair' as const, alias: repoName(r.repo), milestone: ms, rows: [], on: true };
    b.rows.push(r);
    pairs.set(id, b);
  }
  const noneOn = none.length > 0;
  const extra = i.pool.filter((r) => !inView.has(keyOf(r)));
  const others = new Map<string, PreBox>();
  for (const r of extra) {
    if (!msOf(r)) continue;
    const alias = repoName(r.repo);
    const b = others.get(alias) ?? { id: `other-${alias}`, kind: 'other' as const, alias, rows: [], on: false };
    b.rows.push(r);
    others.set(alias, b);
  }
  // Pinned first, then the milestones, no milestone, other aliases, and all repos. @req FR:reactor/focus/pre.order
  const out: PreBox[] = [];
  const pinned = i.pinned.filter((r) => !inView.has(keyOf(r)));
  if (!i.viewIsPinned && pinned.length > 0) out.push({ id: 'pinned', kind: 'pinned', rows: pinned, on: false });
  out.push(...[...pairs.values()].sort((x, y) => compareAliasMilestone({ alias: x.alias ?? '', milestone: x.milestone ?? '' }, { alias: y.alias ?? '', milestone: y.milestone ?? '' })));
  if (pairs.size > 0 && none.length > 0) out.push({ id: 'none', kind: 'none', rows: none, on: noneOn });
  else if (pairs.size === 0) out.push({ id: 'all', kind: 'none', rows: none, on: true });
  out.push(...others.values());
  const poolKeys = new Set([...i.view, ...i.pool].map(keyOf));
  const beyond = i.board.filter((r) => !poolKeys.has(keyOf(r)));
  if (!i.viewIsPinned && beyond.length > 0) out.push({ id: 'allrepos', kind: 'repos', rows: beyond, on: false });
  return out;
}

/** True when the dialog has a real choice: more than one box, or a box that is off. @req FR:reactor/focus/pre.skip */
export const hasChoice = (boxes: PreBox[]): boolean => boxes.length > 1 || boxes.some((b) => !b.on);

/** The PRs of the boxes that are ticked. @req FR:reactor/focus/pre */
export const preRows = (boxes: PreBox[], on: Record<string, boolean>): QueueRow[] => {
  const all = on.allrepos === true;
  return boxes.filter((b) => (b.kind === 'other' && all) || (on[b.id] ?? b.on)).flatMap((b) => b.rows);
};

/** The line of numbers under the title: PRs, files, lines, and spec lines of the chosen PRs. @req FR:reactor/focus/pre.kpis */
export function preKpis(rows: QueueRow[]): { prs: number; files: number; lines: number; spec: number } {
  let files = 0; let lines = 0; let spec = 0;
  for (const r of rows) { const s = r.detail?.size; if (s) { files += s.files; lines += s.added + s.deleted; } spec += r.detail?.xeLines ?? 0; }
  return { prs: rows.length, files, lines, spec };
}
