/**
 * The one rule of what an Autopilot PR needs from a sweep, read from its row: the driver and the board both use it.
 */
import type { QueueRow } from './schema';

/** True when the PR carries a `Needs:` label. */
const needsLabel = (r: QueueRow): boolean => /(^|\|)needs\b/.test(r.detail?.labelKey ?? '');

/** A conflict, open threads, or a failing check: a blocker that a run can name. A running check is a wait, not a fault. @req FR:reactor/queue/groups.sweep */
export const hasBlocker = (r: QueueRow): boolean => {
  const b = r.detail?.blockers;
  return r.group === 'sweep' && !!b && (!!b.conflict || !!b.threads || (!!b.checks && r.detail?.ci !== 'pending'));
};

/**
 * True when an Autopilot PR carries a `Needs:` label and nothing blocks it or waits on a named gate: the label alone says the PR needs the owner, so a run looks at it.
 * A pending check or a requested reviewer is a gate, not a fault.
 * @req FR:reactor/sweep-driver/auto.idle.label
 */
export const labelOnly = (r: QueueRow): boolean => r.group === 'sweep' && needsLabel(r) && !hasBlocker(r) && r.detail?.ci !== 'pending' && !r.detail?.waitingReview;

/**
 * True when an Autopilot PR has a state only its owner side can clear: a conflict, open threads, a failing check, or a `Needs:` label with no gate.
 * Such a PR needs a sweep whatever its fingerprint says, so it never rests in Up to date.
 * @req FR:reactor/queue/groups.sweep
 */
export const ownerBlocked = (r: QueueRow): boolean => hasBlocker(r) || labelOnly(r);
