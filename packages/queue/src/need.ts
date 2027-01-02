/**
 * The one rule of what an Autopilot PR needs from a sweep, read from its row: the driver and the board both use it.
 */
import { approvedClean, type QueueRow } from './schema';

/** True when the PR carries a `Needs:` label. */
const needsLabel = (r: QueueRow): boolean => /(^|\|)needs\b/.test(r.detail?.labelKey ?? '');

/** A conflict, open threads, or a failing check: a blocker that a run can name. A running check is a wait, not a fault. @req FR:reactor/queue/groups.sweep */
/**
 * True when the owner's PR sits in a Needs Autopilot group (draft or not, label or not) with open threads or a change request: the feedback needs a sweep.
 * Draft and the Autopilot label only gate merging and marking ready, never this work. A PR with no feedback stays need-based.
 * @req FR:reactor/sweep-driver/auto.feedback
 */
export const ownerFeedback = (r: QueueRow): boolean => !isAutopilotRow(r) && !!r.group?.startsWith('autopilot') && !r.detail?.draftReview && (!!r.detail?.blockers?.threads || !!r.detail?.blockers?.changes);
export const hasBlocker = (r: QueueRow): boolean => {
  const b = r.detail?.blockers;
  return (isAutopilotRow(r) || ownerFeedback(r)) && !!b && (!!b.conflict || !!b.threads || (!!b.checks && r.detail?.ci !== 'pending'));
};

/**
 * True when an Autopilot PR carries a `Needs:` label and nothing blocks it or waits on a named gate: the label alone says the PR needs the owner, so a run looks at it.
 * A pending check or a requested reviewer is a gate, not a fault.
 * @req FR:reactor/sweep-driver/auto.idle.label
 */
export const labelOnly = (r: QueueRow): boolean => isAutopilotRow(r) && needsLabel(r) && !hasBlocker(r) && (r.detail?.ci !== 'pending' || r.detail?.mergeState === 'CLEAN' || r.detail?.mergeState === 'UNSTABLE') && !r.detail?.waitingReview;

/**
 * True when an Autopilot PR is approved with no blocker and no gate: the sweep merges it, so it is never a resting state.
 * @req FR:reactor/sweep-driver/auto.merge
 */
export const mergeReady = (r: QueueRow): boolean => isAutopilotRow(r) && approvedClean(r) && (r.detail?.ci !== 'pending' || r.detail?.mergeState === 'CLEAN' || r.detail?.mergeState === 'UNSTABLE') && !r.detail?.waitingReview;

/**
 * True when an Autopilot PR has a state only its owner side can clear: a conflict, open threads, a failing check, a `Needs:` label with no gate, or an approval that waits for its merge.
 * Such a PR needs a sweep whatever its fingerprint says, so it never rests.
 * @req FR:reactor/queue/groups.sweep
 */
export const ownerBlocked = (r: QueueRow): boolean => hasBlocker(r) || labelOnly(r) || mergeReady(r);

/**
 * Where an open Autopilot PR belongs. There is no idle place: every PR has work or is due, waits on a named gate, goes to the owner as a bug, or is ready to merge.
 * @req FR:reactor/queue/groups.sweep
 */
export type Place = 'queued' | 'waiting' | 'decision' | 'merge';
export interface PlaceFacts {
  /** A blocker or a `Needs:` label that a run can act on, or no run on record. */
  work: boolean;
  /** The named gate outside Reactor that the PR waits on, in words. */
  gate?: string;
  /** A run ended and nothing changed since. */
  settled?: boolean;
  /** Approved with no blocker and no gate: the sweep merges it. */
  merge?: boolean;
}
export interface Placed { place: Place; /** The gate, for a PR that waits. */ gate?: string; /** The cause, for a PR that goes to the owner. */ cause?: string }
export function placeOf(f: PlaceFacts): Placed {
  const due: Placed = { place: f.merge ? 'merge' : 'queued' };
  if (f.work) return due;
  if (f.gate) return { place: 'waiting', gate: f.gate };
  if (!f.settled) return due;
  return { place: 'decision', cause: f.merge ? 'Autopilot tried to merge the PR and it did not merge' : 'Autopilot ran and changed nothing, and no gate holds the PR' };
}

/** True when a row is an Autopilot PR: it carries the mark, or an older host saved it in the `sweep` group. */
export const isAutopilotRow = (r: QueueRow): boolean => !!r.detail?.autopilot || (r.group as string) === 'sweep';
