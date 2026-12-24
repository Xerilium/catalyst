/**
 * What a run handled: the end of the last run of a PR and what the board showed after it, so only a real change brings the PR back.
 */
import type { QueueRow } from '@xerilium/catalyst-queue/schema';

/** The end of the last run (ms), and the activity and update time the first board read after it showed. */
export interface HandledMark { end: number; fp?: string; upd?: string; /** The head commit a PR with no verdict was reviewed again for. @req FR:reactor/sweep-driver/auto.noverdict */ nv?: string; /** What the PR showed when the run started. @req FR:reactor/sweep-driver/auto.noop */ pre?: string; /** True when the run changed nothing the PR shows: the baseline after it equals what it started with. A PR that is owner blocked then waits for a change like any other. @req FR:reactor/sweep-driver/auto.noop */ noop?: boolean; /** True when the run after a no-op was aimed at the blockers: a second no-op idles the PR. @req FR:reactor/sweep-driver/auto.resolve.pass */ targeted?: boolean }

/**
 * What a run can act on: the head commit, the reviews and comments, the blockers, and the labels the decision logic reads (Autopilot, Paused, WIP, `Needs:`). A display label leaves it the same.
 * Undefined when the row carries no activity, as a list saved by an older host.
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/queue/rows.fields.activity
 */
export function activityOf(r: QueueRow): string | undefined {
  const x = r.detail;
  if (!x || (x.head === undefined && x.talk === undefined)) return undefined;
  return JSON.stringify([x.head ?? '', x.talk ?? 0, x.blockers ?? {}, x.labelKey ?? '']);
}

/** Two fingerprints are the same; a mark saved before labels counted has no label part, and compares on the other three. @req FR:reactor/sweep-driver/auto.handled.labels */
const sameFp = (saved: string, now: string): boolean => {
  if (saved === now) return true;
  try {
    const a = JSON.parse(saved) as unknown[];
    const b = JSON.parse(now) as unknown[];
    return a.length === 3 && JSON.stringify(a) === JSON.stringify(b.slice(0, 3));
  } catch { return false; }
};

/**
 * Whether the PR changed after the run of the mark. The first board read after the run sets the baseline, so the commits and comments of the run itself do not count.
 * Answers the new mark when the baseline was set now.
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/sweep-driver/auto.handled.baseline
 */
export function changedSince(m: HandledMark, r: QueueRow, boardAt: number): { changed: boolean; mark?: HandledMark } {
  const upd = r.detail?.updatedAt;
  // A PR in Not reviewed with no verdict is reviewed once more for each head commit, so the review leaves a verdict. @req FR:reactor/sweep-driver/auto.noverdict
  const head = r.detail?.head;
  if (m.fp !== undefined && r.group === 'unreviewed' && !r.detail?.verdict && head && m.nv !== head) return { changed: true, mark: { ...m, nv: head } };
  if (m.fp === undefined) {
    if (!(boardAt > m.end)) return { changed: false };
    const fp = activityOf(r) ?? '';
    return { changed: false, mark: { ...m, fp, ...(upd ? { upd } : {}), ...(m.pre !== undefined && fp !== '' && m.pre !== '' && sameFp(m.pre, fp) ? { noop: true } : {}) } };
  }
  const fp = activityOf(r);
  if (fp !== undefined && m.fp !== '') return { changed: !sameFp(m.fp, fp) };
  // A mark with no activity takes the activity of the first row that has some, unless the PR was updated after the mark. @req FR:reactor/sweep-driver/auto.handled.upgrade
  if (fp !== undefined && !(Date.parse(upd ?? '') > Date.parse(m.upd ?? '') || (!m.upd && Date.parse(upd ?? '') > m.end))) return { changed: false, mark: { ...m, fp, ...(upd ? { upd } : {}) } };
  // With no activity to compare, a later update time counts.
  return { changed: Date.parse(upd ?? '') > Date.parse(m.upd ?? '') || (!m.upd && Date.parse(upd ?? '') > m.end) };
}

/**
 * True when an Autopilot PR has a state only its owner side can clear: a merge conflict, open threads, or a failing check (a running check is a wait, not a fault).
 * Such a PR always has work for a run, whatever the fingerprint says, so no change mark idles it.
 * @req FR:reactor/sweep-driver/auto.handled
 */
export function ownerBlocked(r: QueueRow): boolean {
  const b = r.detail?.blockers;
  return r.group === 'sweep' && !!b && (!!b.conflict || !!b.threads || (!!b.checks && r.detail?.ci !== 'pending'));
}
