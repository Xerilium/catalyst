/**
 * The row fields that the card reads beyond the board row. Each is optional; the card falls back when the host sends none.
 * @req FR:reactor/focus/layout.actions.valid
 * @req FR:reactor/focus/layout.more
 */
import type { ActionKind, QueueRow } from '@xerilium/catalyst-queue/schema';

export interface FocusExtra {
  /** The actions that are valid for this PR. */
  validActions?: ActionKind[];
  /** The plain phrase for the action to take, when the PR has no question. */
  doNext?: string;
  labels?: { name: string; color?: string }[];
  /** The deep context of the escalation thread. */
  moreContext?: string;
  unblocks?: { repo: string; number: number; title: string }[];
}

export const extraOf = (r: QueueRow): FocusExtra => (r.detail ?? {}) as FocusExtra;

/** The PRs that name this one as their base, when the host sends no list. */
export const unblocksOf = (r: QueueRow, rows: QueueRow[]): { repo: string; number: number; title: string }[] => {
  const sent = extraOf(r).unblocks;
  if (sent) return sent;
  const me = `${r.repo}#${r.number}`.toLowerCase();
  return rows.filter((x) => x.detail?.stackedOn?.toLowerCase() === me).map((x) => ({ repo: x.repo, number: x.number, title: x.detail?.subject ?? x.title }));
};
